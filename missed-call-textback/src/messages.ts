import type { ClientConfig } from "@hvac/shared-config";
import { localDateISO, localParts, type Slot } from "@hvac/shared-calendar";
import { chainTotalMinutes } from "@hvac/shared-escalation";

/**
 * Every outbound template (TASKS §4.4). Config-driven — zero client-specific
 * text in code. Written in plain ASCII (GSM-7) so segment math stays cheap.
 * One question OR one confirmation per message, never both, never stacked.
 */

const SAFETY_TRIGGERS = new Set(["gas_smell", "carbon_monoxide", "smoke"]);

export function openerMessage(cfg: ClientConfig): string {
  return `Sorry we missed you! This is ${cfg.agentName} at ${cfg.companyName}. What's going on with your system?`;
}

export function escalationMessage(cfg: ClientConfig, triggers: string[]): string {
  const minutes = chainTotalMinutes(cfg.escalationChain);
  if (triggers.some((t) => SAFETY_TRIGGERS.has(t))) {
    return `That's urgent - if it's strong, leave the house and call your gas company. Alerting our on-call tech now; expect a call within ${minutes} min.`;
  }
  return `That's urgent. Alerting our on-call tech now; expect a call within ${minutes} min.`;
}

export function slotOfferMessage(slots: Slot[], tz: string, now: Date): string {
  const items = slots
    .slice(0, 3)
    .map((s, i) => `${i + 1}) ${smsSlotLabel(s, tz, now)}`)
    .join(" ");
  return `We can get a tech out: ${items}. Reply with a number.`;
}

export function bookingConfirmation(
  slot: Slot,
  tz: string,
  now: Date,
  address?: string,
): string {
  const where = address ?? "the address we have on file";
  return `You're booked for ${smsSlotLabel(slot, tz, now)} at ${where}. We'll text a reminder before the tech heads out.`;
}

export function nudgeMessage(_cfg: ClientConfig): string {
  return "Still want that system looked at? Reply and I'll get you scheduled.";
}

export function humanCallbackMessage(cfg: ClientConfig): string {
  return `Got it - someone from ${cfg.companyName} will call you shortly to help with this.`;
}

export function p4RoutingMessage(cfg: ClientConfig): string {
  return `Thanks - I'll pass this to the ${cfg.companyName} office and someone will call you back.`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Today 1-3pm" / "Tmrw 9-11am" / "Thu 7-8am" — compact, screenshot-friendly. */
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
