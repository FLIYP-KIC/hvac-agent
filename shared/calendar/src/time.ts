/**
 * Timezone helpers built on Intl — no date library dependency. All storage is
 * UTC; business hours are evaluated in the client's IANA zone (D15). Works for
 * any zone; the pilot default America/Phoenix has no DST, but nothing here
 * assumes that.
 */

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
      hour12: false,
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";
}

export function localParts(tz: string, utc: Date): LocalParts {
  const parts: Record<string, string> = {};
  for (const p of dtf(tz).formatToParts(utc)) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour === "24" ? "0" : parts.hour),
    minute: Number(parts.minute),
    weekday: (parts.weekday ?? "").slice(0, 3).toLowerCase() as LocalParts["weekday"],
  };
}

function tzOffsetMs(tz: string, utc: Date): number {
  const p = localParts(tz, utc);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, utc.getUTCSeconds());
  return asUtc - utc.getTime();
}

/** UTC instant for a wall-clock time in `tz` (two-pass, DST-safe for sane zones). */
export function wallTimeToUtc(
  tz: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    guess = wall - tzOffsetMs(tz, new Date(guess));
  }
  return new Date(guess);
}

/** "YYYY-MM-DD" of an instant in `tz` — the key used for closure dates. */
export function localDateISO(tz: string, utc: Date): string {
  const p = localParts(tz, utc);
  const mm = String(p.month).padStart(2, "0");
  const dd = String(p.day).padStart(2, "0");
  return `${p.year}-${mm}-${dd}`;
}
