import { localDateISO, localParts } from "./time.js";
import type { Slot } from "./index.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "Today 1-3pm" / "Tmrw 9-11am" / "Thu 7-8am" — compact slot label used in
 * SMS confirmations by BOTH systems (they may not import each other, so the
 * presentation of a slot lives with the slot).
 */
export function smsSlotLabel(slot: Slot, tz: string, now: Date): string {
  const slotDate = localDateISO(tz, slot.start);
  let day: string;
  if (slotDate === localDateISO(tz, now)) day = "Today";
  else if (slotDate === localDateISO(tz, new Date(now.getTime() + DAY_MS))) day = "Tmrw";
  else {
    const wd = localParts(tz, slot.start).weekday;
    day = wd.charAt(0).toUpperCase() + wd.slice(1);
  }
  const s = localParts(tz, slot.start).hour;
  const e = localParts(tz, slot.end).hour;
  const h12 = (h: number) => ((h + 11) % 12) + 1;
  const suffix = (h: number) => (h < 12 ? "am" : "pm");
  const range =
    suffix(s) === suffix(e)
      ? `${h12(s)}-${h12(e)}${suffix(e)}`
      : `${h12(s)}${suffix(s)}-${h12(e)}${suffix(e)}`;
  return `${day} ${range}`;
}
