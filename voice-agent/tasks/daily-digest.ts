import { schedules } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { parseClientConfig } from "@hvac/shared-config";
import { sendTwilioSms } from "@hvac/shared-twilio";
import { localDateISO } from "@hvac/shared-calendar";
import { buildDigestMessage, digestDueNow, type DigestCounts } from "../src/digest.js";

/**
 * Hourly sweep: each active client gets their digest during the 18:00 hour in
 * THEIR timezone (D15), exactly once per local day (last_digest_date guard).
 * Deterministic counts — works even when every LLM is down.
 */
export const dailyDigest = schedules.task({
  id: "daily-digest",
  cron: "10 * * * *", // hourly at :10
  run: async () => {
    const db = opsPool();
    const now = new Date();
    const clients = await db.query(
      `SELECT id, config, timezone, last_digest_date FROM clients WHERE status = 'active'`,
      [],
    );
    let sent = 0;
    for (const row of clients.rows) {
      const config = parseClientConfig(row.config);
      if (!digestDueNow(config, now)) continue;
      const localToday = localDateISO(config.timezone, now);
      if (row.last_digest_date === localToday) continue; // already sent today

      const stats = await db.query(
        `SELECT
           (SELECT COUNT(*) FROM calls        WHERE client_id = $1 AND created_at  > now() - interval '24 hours') AS calls,
           (SELECT COUNT(*) FROM missed_calls WHERE client_id = $1 AND received_at > now() - interval '24 hours') AS missed,
           (SELECT COUNT(*) FROM appointments WHERE client_id = $1 AND booked_at   > now() - interval '24 hours') AS booked,
           (SELECT COUNT(*) FROM escalations  WHERE client_id = $1 AND created_at  > now() - interval '24 hours') AS escalations,
           (SELECT COUNT(*) FROM escalations  WHERE client_id = $1 AND created_at  > now() - interval '24 hours'
                                                AND status IN ('pending','exhausted')) AS esc_open,
           (SELECT COUNT(*) FROM conversations WHERE client_id = $1 AND closed_at  > now() - interval '24 hours'
                                                AND state = 'unconverted') AS unconverted`,
        [row.id],
      );
      const s = stats.rows[0]!;
      const counts: DigestCounts = {
        calls: Number(s.calls),
        missedHandled: Number(s.missed),
        booked: Number(s.booked),
        escalations: Number(s.escalations),
        escalationsUnresolved: Number(s.esc_open),
        unconverted: Number(s.unconverted),
      };
      const owner = config.ownerNumbers[0];
      if (!owner) continue;
      const result = await sendTwilioSms(owner, buildDigestMessage(config, counts));
      await db.query(
        `UPDATE clients SET last_digest_date = $1 WHERE id = $2`,
        [localToday, row.id],
      );
      await db.query(
        `INSERT INTO usage_events (client_id, kind, quantity) VALUES ($1, 'sms_segment', $2)`,
        [row.id, result.numSegments],
      );
      sent++;
    }
    return { digestsSent: sent };
  },
});
