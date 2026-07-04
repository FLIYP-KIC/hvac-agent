import { createHmac } from "node:crypto";
import { schedules } from "@trigger.dev/sdk/v3";
import { opsPool, type Queryable } from "@hvac/ops-db";
import { sendTwilioSms } from "@hvac/shared-twilio";
import { scoreCanary, type CanaryStep } from "../src/canary.js";

/**
 * Layer 3 (OBSERVABILITY.md): the daily full-chain backtest. Sends REAL signed
 * webhooks at the REAL gateway for the dedicated canary client (status =
 * 'canary'), then watches Neon for the effects. Exercises: signature path →
 * task triggering → threading → triage regex → templates → DB writes.
 * The canary caller number is fictional, so Twilio sends go nowhere real —
 * outbound failures for that number are expected and only DB effects are scored.
 */

const CANARY_CALLER = "+15005550006"; // Twilio magic test number

function twilioSign(authToken: string, url: string, params: Record<string, string>): string {
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join("");
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
}

async function postSigned(path: string, params: Record<string, string>): Promise<void> {
  const base = process.env.GATEWAY_BASE_URL;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!base || !token) throw new Error("GATEWAY_BASE_URL / TWILIO_AUTH_TOKEN unset");
  const url = `${base}${path}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-twilio-signature": twilioSign(token, url, params),
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`gateway ${path}: HTTP ${res.status}`);
}

async function waitForRow(
  db: Queryable,
  sql: string,
  args: unknown[],
  label: string,
  attempts = 10,
): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    const res = await db.query(sql, args);
    if ((res.rowCount ?? 0) > 0) return;
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`${label}: expected row never appeared`);
}

export const syntheticCanary = schedules.task({
  id: "synthetic-canary",
  cron: "0 16 * * *", // 09:00 Phoenix daily
  run: async () => {
    const db = opsPool();
    const canary = await db.query(
      `SELECT id, twilio_number FROM clients WHERE status = 'canary' LIMIT 1`,
      [],
    );
    const client = canary.rows[0];
    if (!client) return { skipped: "no canary client seeded (see ops-db/sql/seed-canary.sql)" };

    const runId = Date.now();
    const callSid = `CANARY-CALL-${runId}`;
    const p1Sid = `CANARY-P1-${runId}`;

    const steps: CanaryStep[] = [
      {
        name: "missed-call-webhook-accepted",
        run: () =>
          postSigned("/webhooks/twilio/voice-status", {
            CallSid: callSid,
            CallStatus: "no-answer",
            From: CANARY_CALLER,
            To: client.twilio_number,
          }),
      },
      {
        name: "missed-call-row-created",
        run: () =>
          waitForRow(
            db,
            `SELECT 1 FROM missed_calls WHERE call_sid = $1`,
            [callSid],
            "missed_calls",
          ),
      },
      {
        name: "opener-recorded",
        run: () =>
          waitForRow(
            db,
            `SELECT 1 FROM sms_messages m
              JOIN conversations c ON c.id = m.conversation_id
             WHERE c.client_id = $1 AND c.caller_number = $2 AND m.direction = 'out'
               AND m.sent_at > now() - interval '10 minutes'`,
            [client.id, CANARY_CALLER],
            "opener sms_messages",
          ),
      },
      {
        name: "p1-sms-escalates-with-zero-questions",
        run: async () => {
          await postSigned("/webhooks/twilio/sms", {
            MessageSid: p1Sid,
            From: CANARY_CALLER,
            To: client.twilio_number,
            Body: "I smell gas near my furnace",
          });
          await waitForRow(
            db,
            `SELECT 1 FROM escalations WHERE client_id = $1 AND created_at > now() - interval '10 minutes'`,
            [client.id],
            "escalations",
          );
        },
      },
      {
        name: "forged-signature-rejected",
        run: async () => {
          const base = process.env.GATEWAY_BASE_URL!;
          const res = await fetch(`${base}/webhooks/twilio/sms`, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              "x-twilio-signature": "forged",
            },
            body: new URLSearchParams({ MessageSid: "X", From: "+1", To: "+2", Body: "x" }),
          });
          if (res.status !== 403) throw new Error(`expected 403, got ${res.status}`);
        },
      },
    ];

    const result = await scoreCanary(steps);
    await db.query(`INSERT INTO canary_runs (passed, steps) VALUES ($1, $2)`, [
      result.passed,
      JSON.stringify(result.steps),
    ]);
    if (!result.passed) {
      const failed = result.steps.filter((s) => !s.ok).map((s) => s.name).join(", ");
      const ops = process.env.OPS_ALERT_CONTACT;
      if (ops) await sendTwilioSms(ops, `CANARY FAILED: ${failed}. Full chain is not healthy.`);
    }
    return result;
  },
});
