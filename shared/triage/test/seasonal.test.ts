import { describe, expect, test } from "vitest";
import { getSeasonalVerdict } from "../src/seasonal.js";
import { desertComfort } from "@hvac/shared-config";

const seasonal = desertComfort.seasonal;

function fetchStub(handler: (url: string) => Response | Promise<Response>): typeof fetch {
  return (async (input: any) => handler(String(input))) as typeof fetch;
}

const JULY = new Date("2026-07-04T20:00:00Z");
const APRIL = new Date("2026-04-15T20:00:00Z");

describe("getSeasonalVerdict — live weather with fail-toward-urgent fallback (D5)", () => {
  test("NWS success: 104°F → extremeHeat", async () => {
    const f = fetchStub((url) => {
      if (url.includes("api.weather.gov/points"))
        return Response.json({
          properties: { forecastHourly: "https://api.weather.gov/gridpoints/PSR/1,1/forecast/hourly" },
        });
      return Response.json({
        properties: { periods: [{ temperature: 104, temperatureUnit: "F" }] },
      });
    });
    const v = await getSeasonalVerdict(seasonal, JULY, f);
    expect(v).toMatchObject({ extremeHeat: true, extremeCold: false, source: "nws" });
  });

  test("NWS down → Open-Meteo fallback: 72°F → moderate", async () => {
    const f = fetchStub((url) => {
      if (url.includes("api.weather.gov")) throw new Error("nws down");
      return Response.json({ current: { temperature_2m: 72 } });
    });
    const v = await getSeasonalVerdict(seasonal, JULY, f);
    expect(v).toMatchObject({ extremeHeat: false, extremeCold: false, source: "open-meteo" });
  });

  test("both APIs down in July → date-band fallback says extremeHeat (fail toward urgent)", async () => {
    const f = fetchStub(() => {
      throw new Error("everything down");
    });
    const v = await getSeasonalVerdict(seasonal, JULY, f);
    expect(v).toMatchObject({ extremeHeat: true, source: "date-band" });
  });

  test("both APIs down in April (outside both bands) → moderate", async () => {
    const f = fetchStub(() => {
      throw new Error("everything down");
    });
    const v = await getSeasonalVerdict(seasonal, APRIL, f);
    expect(v).toMatchObject({ extremeHeat: false, extremeCold: false, source: "date-band" });
  });

  test("garbage API payload is treated as failure, not as 'no emergency'", async () => {
    const f = fetchStub((url) => {
      if (url.includes("api.weather.gov")) throw new Error("nws down");
      return Response.json({ unexpected: "shape" });
    });
    const v = await getSeasonalVerdict(seasonal, JULY, f);
    expect(v.source).toBe("date-band");
    expect(v.extremeHeat).toBe(true);
  });
});
