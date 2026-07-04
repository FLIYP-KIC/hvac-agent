import { schedules } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { parseClientConfig } from "@hvac/shared-config";
import { sendTwilioSms } from "@hvac/shared-twilio";
import { capStatus } from "../src/caps.js";

/**
 * D11: daily cost visibility for US (the platform owner), not the client.
 * Estimated $ uses blended unit costs from the Build Plan (Retell realistic
 * $0.15-0.20/min — priced against reality, not the headline rate).
 */
const EST_COST = { voice_minutes: 0.18, sms_segment: 0.008, llm_call: 0.01 };

export const usageRollup = schedules.task({
  id: "usage-rollup",
  cron: "0 14 * * *", // 07:00 Phoenix daily
  run: async () => {
    const db = opsPool();
    const rows = await db.query(
      `SELECT c.id, c.company_name, c.config, u.kind, COALESCE(SUM(u.quantity), 0) AS qty
         FROM clients c
         LEFT JOIN usage_events u ON u.client_id = c.id AND u.occurred_at > now() - interval '24 hours'
        WHERE c.status IN ('active','canary')
        GROUP BY c.id, c.company_name, c.config, u.kind`,
      [],
    );
    const byClient = new Map<
      string,
      { name: string; config: unknown; voice: number; sms: number; llm: number }
    >();
    for (const r of rows.rows) {
      const entry = byClient.get(r.id) ?? {
        name: r.company_name,
        config: r.config,
        voice: 0,
        sms: 0,
        llm: 0,
      };
      if (r.kind === "voice_minutes") entry.voice = Number(r.qty);
      if (r.kind === "sms_segment") entry.sms = Number(r.qty);
      if (r.kind === "llm_call") entry.llm = Number(r.qty);
      byClient.set(r.id, entry);
    }

    const lines: string[] = [];
    for (const [id, e] of byClient) {
      const cost =
        e.voice * EST_COST.voice_minutes + e.sms * EST_COST.sms_segment + e.llm * EST_COST.llm_call;
      const status = capStatus(
        { llmCalls: e.llm, smsSegments: e.sms },
        parseClientConfig(e.config).caps,
      );
      lines.push(
        `${e.name}: ${e.voice}min/${e.sms}seg/${e.llm}llm ~$${cost.toFixed(2)}${status !== "ok" ? ` [${status.toUpperCase()} CAP]` : ""}`,
      );
      if (status !== "ok") {
        await db.query(
          `INSERT INTO ops_events (client_id, severity, kind, detail) VALUES ($1, 'warn', 'caps.status', $2)`,
          [id, JSON.stringify({ status, usage: e })],
        );
      }
    }
    const ops = process.env.OPS_ALERT_CONTACT;
    if (ops && lines.length > 0) {
      // Ops rollup can exceed one SMS with many clients; split by 3 clients/message.
      for (let i = 0; i < lines.length; i += 3) {
        await sendTwilioSms(ops, `Usage 24h — ${lines.slice(i, i + 3).join(" | ")}`);
      }
    }
    return { clients: byClient.size };
  },
});
