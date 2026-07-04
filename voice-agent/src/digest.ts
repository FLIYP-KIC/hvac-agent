import type { ClientConfig } from "@hvac/shared-config";
import { localParts } from "@hvac/shared-calendar";

/**
 * Daily owner digest (Phase V3). SMS-only for the pilot (D21c), deterministic
 * counts — no model in the loop, so the digest works even when everything
 * LLM-shaped is down, and can never leak call content it shouldn't (D10:
 * vulnerable-person data is excluded by construction, counts only).
 */

const DIGEST_LOCAL_HOUR = 18; // 6pm client-local, per Build Plan §4

export interface DigestCounts {
  calls: number;
  missedHandled: number;
  booked: number;
  escalations: number;
  escalationsUnresolved: number;
  unconverted: number;
}

/** True during the 18:00 client-local hour. The task guards double-sends with last_digest_date. */
export function digestDueNow(cfg: ClientConfig, now: Date): boolean {
  return localParts(cfg.timezone, now).hour === DIGEST_LOCAL_HOUR;
}

export function buildDigestMessage(cfg: ClientConfig, c: DigestCounts): string {
  const parts = [
    `${cfg.companyName} today: ${c.calls} calls answered, ${c.missedHandled} missed calls texted back, ${c.booked} booked.`,
  ];
  if (c.escalations > 0) {
    parts.push(
      c.escalationsUnresolved > 0
        ? `NEEDS ATTENTION: ${c.escalationsUnresolved} emergency escalation(s) unacknowledged.`
        : `${c.escalations} emergency handled.`,
    );
  }
  if (c.unconverted > 0) parts.push(`${c.unconverted} lead(s) went quiet.`);
  parts.push(`Text STATUS anytime.`);
  return parts.join(" ");
}
