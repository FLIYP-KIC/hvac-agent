import type { ClientConfig } from "@hvac/shared-config";
import type { SeasonalVerdict } from "./detect.js";

type SeasonalConfig = ClientConfig["seasonal"];

const WEATHER_TIMEOUT_MS = 4000;

/**
 * Seasonal verdict for the P1 rules (D5): live weather first (NWS, free/keyless,
 * then Open-Meteo), date-band fallback last — and the fallback FAILS TOWARD
 * URGENT: inside the configured months, a dead system is treated as an emergency
 * when we can't know the temperature.
 */
export async function getSeasonalVerdict(
  cfg: SeasonalConfig,
  now: Date = new Date(),
  fetchImpl: typeof fetch = fetch,
): Promise<SeasonalVerdict> {
  try {
    const tempF = await nwsTempF(cfg, fetchImpl);
    return verdictFromTemp(cfg, tempF, "nws");
  } catch {
    // fall through
  }
  try {
    const tempF = await openMeteoTempF(cfg, fetchImpl);
    return verdictFromTemp(cfg, tempF, "open-meteo");
  } catch {
    // fall through
  }
  const month = now.getUTCMonth() + 1;
  return {
    extremeHeat: cfg.noCoolP1Months.includes(month),
    extremeCold: cfg.noHeatP1Months.includes(month),
    source: "date-band",
  };
}

function verdictFromTemp(
  cfg: SeasonalConfig,
  tempF: number,
  source: SeasonalVerdict["source"],
): SeasonalVerdict {
  return {
    extremeHeat: tempF >= cfg.extremeHeatF,
    extremeCold: tempF <= cfg.extremeColdF,
    source,
  };
}

function requireFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label}: expected a finite number, got ${String(value)}`);
  }
  return value;
}

async function fetchJson(fetchImpl: typeof fetch, url: string): Promise<any> {
  const res = await fetchImpl(url, {
    signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS),
    headers: {
      // NWS requires an identifying User-Agent; harmless elsewhere.
      "User-Agent": "hvac-agent (github.com/FLIYP-KIC/hvac-agent)",
      Accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function nwsTempF(cfg: SeasonalConfig, fetchImpl: typeof fetch): Promise<number> {
  const point = await fetchJson(
    fetchImpl,
    `https://api.weather.gov/points/${cfg.latitude},${cfg.longitude}`,
  );
  const hourlyUrl = point?.properties?.forecastHourly;
  if (typeof hourlyUrl !== "string") throw new Error("NWS: no forecastHourly url");
  const forecast = await fetchJson(fetchImpl, hourlyUrl);
  const period = forecast?.properties?.periods?.[0];
  const temp = requireFiniteNumber(period?.temperature, "NWS temperature");
  const unit = period?.temperatureUnit;
  return unit === "C" ? temp * 1.8 + 32 : temp;
}

async function openMeteoTempF(cfg: SeasonalConfig, fetchImpl: typeof fetch): Promise<number> {
  const data = await fetchJson(
    fetchImpl,
    `https://api.open-meteo.com/v1/forecast?latitude=${cfg.latitude}&longitude=${cfg.longitude}&current=temperature_2m&temperature_unit=fahrenheit`,
  );
  return requireFiniteNumber(data?.current?.temperature_2m, "Open-Meteo temperature");
}
