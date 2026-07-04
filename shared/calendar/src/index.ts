import type { ClientConfig } from "@hvac/shared-config";
import { localDateISO, localParts, wallTimeToUtc } from "./time.js";

export interface Interval {
  start: Date;
  end: Date;
}

export interface Slot {
  start: Date;
  end: Date;
  techCalendarId: string;
}

/**
 * The ONE calendar surface both systems use (D4). Google implementation in
 * google.ts; tests inject fakes. Tasks import this library; Retell reaches it
 * mid-call through the gateway's HTTP wrapper — same functions either way.
 */
export interface CalendarProvider {
  getBusy(calendarIds: string[], from: Date, to: Date): Promise<Map<string, Interval[]>>;
  isSlotFree(calendarId: string, start: Date, end: Date): Promise<boolean>;
  createEvent(
    calendarId: string,
    event: { start: Date; end: Date; summary: string; description: string },
  ): Promise<string>;
}

export class SlotTakenError extends Error {
  constructor(slot: Slot) {
    super(
      `slot ${slot.start.toISOString()}–${slot.end.toISOString()} on ${slot.techCalendarId} was taken concurrently`,
    );
    this.name = "SlotTakenError";
  }
}

export interface SlotQuery {
  now?: Date;
  /** Calendar days to scan, starting from "today" in the client's zone. */
  days?: number;
  /** Max slots returned. Text-back offers 2–3; voice reads out up to 3. */
  count?: number;
  /** Local dates ("YYYY-MM-DD") the business is closed — client_closures rows (D17). */
  closures?: string[];
  minNoticeMinutes?: number;
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

function candidateWindows(config: ClientConfig, q: Required<SlotQuery>): Interval[] {
  const windows: Interval[] = [];
  const earliestStart = new Date(q.now.getTime() + q.minNoticeMinutes * 60 * 1000);

  for (let d = 0; d < q.days; d++) {
    // Anchor each scanned day by local date of (now + d days). Noon-UTC offset
    // avoids day-boundary drift when the local date differs from the UTC date.
    const probe = new Date(q.now.getTime() + d * DAY_MS);
    const p = localParts(config.timezone, probe);
    const dateISO = localDateISO(config.timezone, probe);
    if (q.closures.includes(dateISO)) continue;

    const hours = config.businessHours[p.weekday as (typeof WEEKDAYS)[number]];
    if (!hours) continue;

    const [openH, openM] = hours.open.split(":").map(Number) as [number, number];
    const [closeH, closeM] = hours.close.split(":").map(Number) as [number, number];
    const open = wallTimeToUtc(config.timezone, p.year, p.month, p.day, openH, openM);
    const close = wallTimeToUtc(config.timezone, p.year, p.month, p.day, closeH, closeM);

    const step = config.appointmentWindowMinutes * 60 * 1000;
    for (let t = open.getTime(); t + step <= close.getTime(); t += step) {
      const start = new Date(t);
      if (start < earliestStart) continue;
      windows.push({ start, end: new Date(t + step) });
    }
  }
  return windows;
}

function overlaps(busy: Interval[], w: Interval): boolean {
  return busy.some((b) => b.start < w.end && b.end > w.start);
}

/**
 * 2–3 real open windows: business hours in client-local time, closures skipped,
 * availability = union of per-tech calendars, assignment = first available (D16).
 */
export async function getAvailableSlots(
  provider: CalendarProvider,
  config: ClientConfig,
  query: SlotQuery = {},
): Promise<Slot[]> {
  const q: Required<SlotQuery> = {
    now: query.now ?? new Date(),
    days: query.days ?? 7,
    count: query.count ?? 3,
    closures: query.closures ?? [],
    minNoticeMinutes: query.minNoticeMinutes ?? 60,
  };
  const windows = candidateWindows(config, q);
  if (windows.length === 0) return [];

  const calendarIds = config.calendars.map((c) => c.calendarId);
  const busy = await provider.getBusy(
    calendarIds,
    windows[0]!.start,
    windows[windows.length - 1]!.end,
  );

  const slots: Slot[] = [];
  for (const w of windows) {
    const free = calendarIds.find((id) => !overlaps(busy.get(id) ?? [], w));
    if (free) slots.push({ start: w.start, end: w.end, techCalendarId: free });
    if (slots.length >= q.count) break;
  }
  return slots;
}

/** Is the business open at this instant, in its own timezone? (hours + weekday only) */
export function isOpenAt(config: ClientConfig, at: Date): boolean {
  const p = localParts(config.timezone, at);
  const hours = config.businessHours[p.weekday as (typeof WEEKDAYS)[number]];
  if (!hours) return false;
  const minutes = p.hour * 60 + p.minute;
  const [oh, om] = hours.open.split(":").map(Number) as [number, number];
  const [ch, cm] = hours.close.split(":").map(Number) as [number, number];
  return minutes >= oh * 60 + om && minutes < ch * 60 + cm;
}

/**
 * Book with a re-verify at write time (D14): between offering a slot and the
 * caller picking it, another caller may have taken it. Verify → create; taken ⇒
 * SlotTakenError and the caller flow re-offers fresh slots. Never guess.
 */
export async function bookSlot(
  provider: CalendarProvider,
  _config: ClientConfig,
  slot: Slot,
  details: { summary: string; description: string },
): Promise<{ calendarEventId: string }> {
  const stillFree = await provider.isSlotFree(slot.techCalendarId, slot.start, slot.end);
  if (!stillFree) throw new SlotTakenError(slot);
  const calendarEventId = await provider.createEvent(slot.techCalendarId, {
    start: slot.start,
    end: slot.end,
    summary: details.summary,
    description: details.description,
  });
  return { calendarEventId };
}

export { localDateISO, localParts, wallTimeToUtc } from "./time.js";
export { smsSlotLabel } from "./format.js";
export { googleCalendarProvider } from "./google.js";
