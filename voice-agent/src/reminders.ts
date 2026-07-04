import type { ClientConfig } from "@hvac/shared-config";
import { smsSlotLabel, type Slot } from "@hvac/shared-calendar";

/**
 * Appointment reminders — backs the "we'll text a reminder before the tech
 * heads out" line in every booking confirmation. Selection window + a
 * reminder_sent flag guarantee exactly one reminder per appointment.
 */

const WINDOW_MS = 2 * 60 * 60 * 1000;

export function reminderWindow(now: Date): { from: Date; to: Date } {
  return { from: now, to: new Date(now.getTime() + WINDOW_MS) };
}

export function reminderMessage(slot: Slot, cfg: ClientConfig, now: Date): string {
  return `Reminder: your ${cfg.companyName} tech is scheduled for ${smsSlotLabel(slot, cfg.timezone, now)}. Reply here if anything changed.`;
}
