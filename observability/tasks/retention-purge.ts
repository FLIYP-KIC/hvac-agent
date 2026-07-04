import { schedules } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { retentionCutoffs } from "../src/retention.js";

/**
 * D10: retention is enforced, not aspirational. Transcripts and SMS bodies are
 * REDACTED in place (the row/audit trail survives, the content doesn't);
 * usage/ops/appointments age out entirely. Every run logs a summary row —
 * an audit trail that deletion actually happens. Retell recording retention
 * (30d) is configured Retell-side (MANUAL_SETUP A8).
 */
export const retentionPurge = schedules.task({
  id: "retention-purge",
  cron: "30 9 * * *", // 02:30 Phoenix daily
  run: async () => {
    const db = opsPool();
    const cutoffs = retentionCutoffs(new Date());

    const transcripts = await db.query(
      `UPDATE calls SET transcript = NULL, recording_url = NULL
        WHERE created_at < $1 AND transcript IS NOT NULL`,
      [cutoffs.transcripts],
    );
    const sms = await db.query(
      `UPDATE sms_messages SET body = '[redacted per retention policy]'
        WHERE sent_at < $1 AND body <> '[redacted per retention policy]'`,
      [cutoffs.smsBodies],
    );
    const usage = await db.query(`DELETE FROM usage_events WHERE occurred_at < $1`, [
      cutoffs.usageAndOps,
    ]);
    const ops = await db.query(
      `DELETE FROM ops_events WHERE occurred_at < $1 AND kind <> 'retention.purged'`,
      [cutoffs.usageAndOps],
    );
    const appts = await db.query(`DELETE FROM appointments WHERE booked_at < $1`, [
      cutoffs.appointments,
    ]);

    const summary = {
      transcriptsRedacted: transcripts.rowCount ?? 0,
      smsBodiesRedacted: sms.rowCount ?? 0,
      usageDeleted: usage.rowCount ?? 0,
      opsDeleted: ops.rowCount ?? 0,
      appointmentsDeleted: appts.rowCount ?? 0,
    };
    await db.query(
      `INSERT INTO ops_events (severity, kind, detail) VALUES ('info', 'retention.purged', $1)`,
      [JSON.stringify(summary)],
    );
    return summary;
  },
});
