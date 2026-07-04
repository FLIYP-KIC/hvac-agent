import { describe, expect, test } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import { isOpenAt } from "@hvac/shared-calendar";
import { deadmanVerdict } from "../src/deadman.js";
import { capStatus } from "../src/caps.js";
import { retentionCutoffs } from "../src/retention.js";
import { scoreCanary, type CanaryStep } from "../src/canary.js";

const MONDAY_10AM = new Date("2026-07-06T17:00:00Z"); // Monday 10:00 Phoenix
const MONDAY_3AM = new Date("2026-07-06T10:00:00Z"); // Monday 03:00 Phoenix
const SUNDAY_NOON = new Date("2026-07-05T19:00:00Z"); // Sunday closed

describe("isOpenAt — business-hours evaluation in client-local time (D15)", () => {
  test("open during Monday business hours", () => {
    expect(isOpenAt(desertComfort, MONDAY_10AM)).toBe(true);
  });
  test("closed at 3am and on closed days", () => {
    expect(isOpenAt(desertComfort, MONDAY_3AM)).toBe(false);
    expect(isOpenAt(desertComfort, SUNDAY_NOON)).toBe(false);
  });
});

describe("deadmanVerdict — silence during business hours means something is dark (Layer 1)", () => {
  test("alerts after 2 consecutive silent business-hour windows", () => {
    const v = deadmanVerdict({
      config: desertComfort,
      now: MONDAY_10AM,
      eventsInWindow: 0,
      previousSilentWindows: 1,
    });
    expect(v).toMatchObject({ alert: true, silentWindows: 2 });
  });

  test("one silent window is not yet an alert (quiet mornings happen)", () => {
    const v = deadmanVerdict({
      config: desertComfort,
      now: MONDAY_10AM,
      eventsInWindow: 0,
      previousSilentWindows: 0,
    });
    expect(v).toMatchObject({ alert: false, silentWindows: 1 });
  });

  test("any event resets the counter", () => {
    const v = deadmanVerdict({
      config: desertComfort,
      now: MONDAY_10AM,
      eventsInWindow: 3,
      previousSilentWindows: 5,
    });
    expect(v).toMatchObject({ alert: false, silentWindows: 0 });
  });

  test("outside business hours silence is expected — no alert, counter frozen", () => {
    const v = deadmanVerdict({
      config: desertComfort,
      now: MONDAY_3AM,
      eventsInWindow: 0,
      previousSilentWindows: 1,
    });
    expect(v).toMatchObject({ alert: false, silentWindows: 1 });
  });
});

describe("capStatus (D11)", () => {
  const caps = desertComfort.caps;
  test("ok under soft", () => {
    expect(capStatus({ llmCalls: 10, smsSegments: 10 }, caps)).toBe("ok");
  });
  test("soft between soft and hard", () => {
    expect(capStatus({ llmCalls: 250, smsSegments: 10 }, caps)).toBe("soft");
  });
  test("hard at hard", () => {
    expect(capStatus({ llmCalls: 10, smsSegments: 800 }, caps)).toBe("hard");
  });
});

describe("retentionCutoffs (D10)", () => {
  test("windows: transcripts/SMS 90d, usage/ops 13mo, appointments 24mo", () => {
    const now = new Date("2026-07-06T00:00:00Z");
    const c = retentionCutoffs(now);
    expect(c.transcripts.toISOString().slice(0, 10)).toBe("2026-04-07");
    expect(c.smsBodies.toISOString().slice(0, 10)).toBe("2026-04-07");
    expect(c.usageAndOps.toISOString().slice(0, 7)).toBe("2025-06");
    expect(c.appointments.toISOString().slice(0, 7)).toBe("2024-07");
  });
});

describe("scoreCanary — full-chain backtest scorer (Layer 3)", () => {
  const ok = (name: string): CanaryStep => ({ name, run: async () => {} });
  const boom = (name: string): CanaryStep => ({
    name,
    run: async () => {
      throw new Error("step exploded");
    },
  });

  test("all steps pass → passed, every step recorded", async () => {
    const r = await scoreCanary([ok("missed-call"), ok("opener-arrived"), ok("booking")]);
    expect(r.passed).toBe(true);
    expect(r.steps.map((s) => s.ok)).toEqual([true, true, true]);
  });

  test("a failing step fails the run but later steps still execute and record", async () => {
    const r = await scoreCanary([ok("missed-call"), boom("opener-arrived"), ok("p1-escalation")]);
    expect(r.passed).toBe(false);
    expect(r.steps[1]).toMatchObject({ name: "opener-arrived", ok: false });
    expect(r.steps[1]!.detail).toContain("step exploded");
    expect(r.steps[2]!.ok).toBe(true);
  });
});
