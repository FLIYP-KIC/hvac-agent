import { schedules } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { parseClientConfig } from "@hvac/shared-config";
import { sendTwilioSms } from "@hvac/shared-twilio";
import { reminderMessage, reminderWindow } from "../src/reminders.js";

/**
 * Backs the "we'll text a reminder before the tech heads out" promise made in
 * every booking confirmation. Half-hourly sweep; reminder_sent flag guarantees
 * exactly one reminder per appointment even across overlapping windows.
 */
export const appointmentReminder = schedules.task({
  id: "appointment-reminder",
  cron: "*/30 * * * *",
  run: async () => {
    const db = opsPool();
    const now = new Date();
    const { from, to } = reminderWindow(now);
    const due = await db.query(
      `SELECT a.id, a.caller_number, a.slot_start, a.slot_end, a.tech_calendar_id, c.config
         FROM appointments a JOIN clients c ON c.id = a.client_id
        WHERE a.status = 'booked' AND a.reminder_sent = false
          AND a.slot_start >= $1 AND a.slot_start < $2`,
      [from, to],
    );
    let sent = 0;
    for (const row of due.rows) {
      const config = parseClientConfig(row.config);
      const slot = {
        start: new Date(row.slot_start),
        end: new Date(row.slot_end),
        techCalendarId: row.tech_calendar_id,
      };
      await sendTwilioSms(row.caller_number, reminderMessage(slot, config, now));
      await db.query(`UPDATE appointments SET reminder_sent = true WHERE id = $1`, [row.id]);
      sent++;
    }
    return { remindersSent: sent };
  },
});
