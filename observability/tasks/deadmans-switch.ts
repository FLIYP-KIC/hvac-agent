import { schedules } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { parseClientConfig } from "@hvac/shared-config";
import { sendTwilioSms } from "@hvac/shared-twilio";
import { deadmanVerdict } from "../src/deadman.js";

/**
 * Layer 1 (OBSERVABILITY.md): every 30 min, notice silence that shouldn't be
 * silent. Silent-window counters ride on the heartbeats table; the switch's
 * own heartbeat row is the backstop signal Trigger.dev failure alerts watch.
 */
export const deadmansSwitch = schedules.task({
  id: "deadmans-switch",
  cron: "*/30 * * * *",
  run: async () => {
    const db = opsPool();
    const now = new Date();
    const opsContact = process.env.OPS_ALERT_CONTACT;

    // Gateway liveness first — if the front door is dark, every client is.
    const base = process.env.GATEWAY_BASE_URL;
    if (base) {
      try {
        const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (error) {
        if (opsContact) {
          await sendTwilioSms(opsContact, `ALERT: gateway /health failing (${String(error).slice(0, 80)}). Webhooks are bouncing.`);
        }
        await db.query(
          `INSERT INTO ops_events (severity, kind, detail) VALUES ('error', 'deadman.gateway_down', $1)`,
          [JSON.stringify({ error: String(error) })],
        );
      }
    }

    const clients = await db.query(
      `SELECT id, company_name, config FROM clients WHERE status = 'active'`,
      [],
    );
    for (const row of clients.rows) {
      const config = parseClientConfig(row.config);
      const events = await db.query(
        `SELECT (SELECT COUNT(*) FROM webhook_events WHERE received_at > now() - interval '30 minutes') +
                (SELECT COUNT(*) FROM sms_messages WHERE client_id = $1 AND sent_at > now() - interval '30 minutes') AS n`,
        [row.id],
      );
      // The silent-window counter rides on the latest deadman.window ops_event.
      const prevCount = await db.query(
        `SELECT COALESCE((detail->>'silentWindows')::int, 0) AS n FROM ops_events
          WHERE kind = 'deadman.window' AND client_id = $1 ORDER BY occurred_at DESC LIMIT 1`,
        [row.id],
      );
      const verdict = deadmanVerdict({
        config,
        now,
        eventsInWindow: Number(events.rows[0]?.n ?? 0),
        previousSilentWindows: Number(prevCount.rows[0]?.n ?? 0),
      });
      await db.query(
        `INSERT INTO ops_events (client_id, severity, kind, detail) VALUES ($1, $2, 'deadman.window', $3)`,
        [
          row.id,
          verdict.alert ? "error" : "info",
          JSON.stringify({ silentWindows: verdict.silentWindows, alert: verdict.alert }),
        ],
      );
      if (verdict.alert && opsContact) {
        await sendTwilioSms(
          opsContact,
          `ALERT: ${row.company_name} — ${verdict.reason}. Twilio/Retell/gateway may be dark.`,
        );
      }
    }

    await db.query(
      `INSERT INTO heartbeats (name, beat_at) VALUES ('deadmans-switch', now())
       ON CONFLICT (name) DO UPDATE SET beat_at = now()`,
      [],
    );
    return { checked: clients.rows.length };
  },
});
