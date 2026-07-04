import { describe, expect, test } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import {
  getAvailableSlots,
  bookSlot,
  SlotTakenError,
  type CalendarProvider,
  type Interval,
} from "../src/index.js";

/** Phoenix is UTC-7 year-round (no DST): 07:00 local = 14:00Z, 18:00 local = 01:00Z next day. */
const TECH1 = "PLACEHOLDER_TECH1_CALENDAR_ID";
const TECH2 = "PLACEHOLDER_TECH2_CALENDAR_ID";

// Monday 2026-07-06. "now" = Sunday evening local so Monday is fully in the future.
const NOW = new Date("2026-07-06T01:00:00Z"); // Sunday 18:00 Phoenix

function fakeProvider(busy: Record<string, Interval[]>): CalendarProvider & {
  created: Array<{ calendarId: string; start: Date; end: Date; summary: string }>;
} {
  const created: Array<{ calendarId: string; start: Date; end: Date; summary: string }> = [];
  return {
    created,
    async getBusy(calendarIds, _from, _to) {
      const map = new Map<string, Interval[]>();
      for (const id of calendarIds) map.set(id, busy[id] ?? []);
      return map;
    },
    async isSlotFree(calendarId, start, end) {
      const intervals = busy[calendarId] ?? [];
      return !intervals.some((b) => b.start < end && b.end > start);
    },
    async createEvent(calendarId, { start, end, summary }) {
      created.push({ calendarId, start, end, summary });
      return `evt-${created.length}`;
    },
  };
}

describe("getAvailableSlots (D4/D16)", () => {
  test("offers only business-hours windows in client-local time (Mon 7am Phoenix = 14:00Z)", async () => {
    const provider = fakeProvider({});
    const slots = await getAvailableSlots(provider, desertComfort, {
      now: NOW,
      days: 2, // scans Sun (closed) + Mon
      count: 3,
    });
    expect(slots.length).toBe(3);
    expect(slots[0]!.start.toISOString()).toBe("2026-07-06T14:00:00.000Z");
    expect(slots[0]!.end.toISOString()).toBe("2026-07-06T15:00:00.000Z");
  });

  test("union across tech calendars: tech1 busy, tech2 free ⇒ window still offered on tech2", async () => {
    const monday7am = { start: new Date("2026-07-06T14:00:00Z"), end: new Date("2026-07-06T15:00:00Z") };
    const provider = fakeProvider({ [TECH1]: [monday7am] });
    const slots = await getAvailableSlots(provider, desertComfort, { now: NOW, days: 2, count: 1 });
    expect(slots[0]!.start.toISOString()).toBe("2026-07-06T14:00:00.000Z");
    expect(slots[0]!.techCalendarId).toBe(TECH2);
  });

  test("window skipped only when every tech is busy", async () => {
    const monday7am = { start: new Date("2026-07-06T14:00:00Z"), end: new Date("2026-07-06T15:00:00Z") };
    const provider = fakeProvider({ [TECH1]: [monday7am], [TECH2]: [monday7am] });
    const slots = await getAvailableSlots(provider, desertComfort, { now: NOW, days: 2, count: 1 });
    expect(slots[0]!.start.toISOString()).toBe("2026-07-06T15:00:00.000Z");
  });

  test("closed days (Sunday) and closure dates (D17 CLOSED command) are never offered", async () => {
    const provider = fakeProvider({});
    const slots = await getAvailableSlots(provider, desertComfort, {
      now: new Date("2026-07-04T20:00:00Z"), // Saturday 13:00 Phoenix
      days: 2, // Sat + Sun
      count: 10,
      closures: ["2026-07-04"], // owner texted CLOSED for the 4th
    });
    expect(slots.length).toBe(0); // Sat closed by owner, Sun closed by hours
  });

  test("never offers a window that has already started (minimum notice)", async () => {
    const provider = fakeProvider({});
    const midMonday = new Date("2026-07-06T17:30:00Z"); // Monday 10:30 Phoenix
    const slots = await getAvailableSlots(provider, desertComfort, {
      now: midMonday,
      days: 1,
      count: 1,
    });
    // next aligned window with 60-min notice: 12:00 local (11:30+notice rounds past 11:00)
    expect(slots[0]!.start.getTime()).toBeGreaterThanOrEqual(
      new Date("2026-07-06T19:00:00Z").getTime(),
    );
  });

  test("returns chronological slots capped at count", async () => {
    const provider = fakeProvider({});
    const slots = await getAvailableSlots(provider, desertComfort, { now: NOW, days: 3, count: 3 });
    expect(slots.length).toBe(3);
    const times = slots.map((s) => s.start.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });
});

describe("bookSlot — race-safe (D14)", () => {
  const slot = {
    start: new Date("2026-07-06T14:00:00Z"),
    end: new Date("2026-07-06T15:00:00Z"),
    techCalendarId: TECH1,
  };

  test("re-verifies then creates the event", async () => {
    const provider = fakeProvider({});
    const result = await bookSlot(provider, desertComfort, slot, {
      summary: "AC repair — P2",
      description: "Caller: +16025550100",
    });
    expect(result.calendarEventId).toBe("evt-1");
    expect(provider.created[0]!.calendarId).toBe(TECH1);
  });

  test("throws SlotTakenError and creates nothing when the window was grabbed concurrently", async () => {
    const provider = fakeProvider({
      [TECH1]: [{ start: slot.start, end: slot.end }],
    });
    await expect(
      bookSlot(provider, desertComfort, slot, { summary: "x", description: "" }),
    ).rejects.toBeInstanceOf(SlotTakenError);
    expect(provider.created.length).toBe(0);
  });
});
