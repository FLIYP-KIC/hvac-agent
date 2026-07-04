import { describe, expect, test } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import { buildDigestMessage, digestDueNow, type DigestCounts } from "../src/digest.js";
import { reminderMessage, reminderWindow } from "../src/reminders.js";
import { countSegments } from "@hvac/shared-twilio";

const counts: DigestCounts = {
  calls: 12,
  missedHandled: 4,
  booked: 5,
  escalations: 1,
  escalationsUnresolved: 0,
  unconverted: 2,
};

describe("daily digest (Phase V3, D21c SMS-only)", () => {
  test("due exactly at 18:00 client-local, not at other hours", () => {
    // 18:00 Phoenix = 01:00 UTC next day
    expect(digestDueNow(desertComfort, new Date("2026-07-07T01:10:00Z"))).toBe(true);
    expect(digestDueNow(desertComfort, new Date("2026-07-06T20:00:00Z"))).toBe(false);
  });

  test("message carries the day's counts and fits in 2 segments", () => {
    const msg = buildDigestMessage(desertComfort, counts);
    expect(msg).toContain("12");
    expect(msg).toContain("5 booked");
    expect(msg).toContain("1 emergency");
    expect(countSegments(msg)).toBeLessThanOrEqual(2);
  });

  test("unresolved escalations are called out loudly", () => {
    const msg = buildDigestMessage(desertComfort, { ...counts, escalationsUnresolved: 1 });
    expect(msg).toContain("NEEDS ATTENTION");
  });

  test("never contains vulnerable-person information (D10)", () => {
    const msg = buildDigestMessage(desertComfort, counts);
    expect(msg.toLowerCase()).not.toContain("vulnerable");
    expect(msg.toLowerCase()).not.toContain("elderly");
  });
});

describe("appointment reminders", () => {
  test("window selects appointments starting 0-2h out", () => {
    const now = new Date("2026-07-07T14:00:00Z");
    const { from, to } = reminderWindow(now);
    expect(from.toISOString()).toBe("2026-07-07T14:00:00.000Z");
    expect(to.toISOString()).toBe("2026-07-07T16:00:00.000Z");
  });

  test("reminder is one segment with the window label", () => {
    const msg = reminderMessage(
      {
        start: new Date("2026-07-07T16:00:00Z"),
        end: new Date("2026-07-07T18:00:00Z"),
        techCalendarId: "cal-1",
      },
      desertComfort,
      new Date("2026-07-07T14:00:00Z"),
    );
    expect(msg).toContain("Today 9-11am");
    expect(msg).toContain("Desert Comfort");
    expect(countSegments(msg)).toBe(1);
  });
});
