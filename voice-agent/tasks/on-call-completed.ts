import { task, tasks } from "@trigger.dev/sdk/v3";
import Anthropic from "@anthropic-ai/sdk";
import { opsPool, recordWebhookEvent } from "@hvac/ops-db";
import { parseClientConfig } from "@hvac/shared-config";
import { getSeasonalVerdict } from "@hvac/shared-triage";
import { bookSlot, googleCalendarProvider } from "@hvac/shared-calendar";
import { sendTwilioSms } from "@hvac/shared-twilio";
import { handleCallCompleted, type VoiceDeps } from "../src/postcall.js";

void Anthropic; // reserved for digest reuse; voice reasoning is Retell-hosted (D19)

/**
 * Production wiring for the post-call spine. Idempotent by Retell call_id.
 * The spine itself (src/postcall.ts) is where all decisions live and is fully
 * unit-tested; this file is effects only.
 */
export const onCallCompleted = task({
  id: "on-call-completed",
  run: async (payload: { event?: string; call?: { call_id?: string; to_number?: string } }) => {
    const db = opsPool();
    const callId = payload?.call?.call_id;
    if (typeof callId !== "string" || !callId) return { skipped: "no call_id" };

    const firstTime = await recordWebhookEvent(db, "retell.call-completed", callId);
    if (!firstTime) return { skipped: "duplicate webhook" };

    const toNumber = payload?.call?.to_number ?? "";
    const res = await db.query(
      `SELECT id, config, timezone FROM clients WHERE twilio_number = $1 AND status IN ('active','canary')`,
      [toNumber],
    );
    const row = res.rows[0];
    if (!row) return { skipped: `no active client for ${toNumber}` };
    const config = parseClientConfig(row.config);
    const provider = googleCalendarProvider();

    const deps: VoiceDeps = {
      config,
      clientId: row.id,
      now: () => new Date(),
      seasonal: () => getSeasonalVerdict(config.seasonal),
      book: async (slot, details) => {
        const result = await bookSlot(provider, config, slot, details);
        await db.query(
          `INSERT INTO appointments (client_id, caller_number, slot_start, slot_end, tech_calendar_id, calendar_event_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [row.id, details.callerNumber, slot.start, slot.end, slot.techCalendarId, result.calendarEventId],
        );
        return result;
      },
      sendSms: async (to, body) => {
        const sent = await sendTwilioSms(to, body);
        await db.query(
          `INSERT INTO usage_events (client_id, kind, quantity) VALUES ($1, 'sms_segment', $2)`,
          [row.id, sent.numSegments],
        );
      },
      escalate: async ({ callerNumber, summary, triggers }) => {
        const inserted = await db.query(
          `INSERT INTO escalations (client_id, source, caller_number, summary, chain)
           VALUES ($1, 'voice', $2, $3, $4) RETURNING id`,
          [row.id, callerNumber, summary.slice(0, 500), JSON.stringify(config.escalationChain)],
        );
        await tasks.trigger("escalation-timeout", {
          escalationId: inserted.rows[0]!.id,
          expectedHop: 0,
        });
        await db.query(
          `INSERT INTO ops_events (client_id, severity, kind, detail)
           VALUES ($1, 'error', 'escalation.created', $2)`,
          [row.id, JSON.stringify({ source: "voice", triggers })],
        );
      },
      triggerTextBack: async ({ callId: id, from, to }) => {
        await tasks.trigger("on-missed-call", {
          callSid: `retell-${id}`,
          from,
          to,
          callStatus: "voice-unresolved",
          source: "voice-unresolved",
        });
      },
      saveCall: async (record) => {
        await db.query(
          `INSERT INTO calls (client_id, retell_call_id, caller_number, transcript, model_tier,
                              regex_tier, final_tier, outcome, vulnerable_person, recording_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (retell_call_id) DO NOTHING`,
          [
            row.id,
            record.retellCallId,
            record.callerNumber,
            record.transcript,
            record.modelTier,
            record.regexTier,
            record.finalTier,
            record.outcome,
            record.vulnerablePerson,
            record.recordingUrl,
          ],
        );
      },
      logUsage: async (kind, quantity) => {
        await db.query(
          `INSERT INTO usage_events (client_id, kind, quantity) VALUES ($1, $2, $3)`,
          [row.id, kind, quantity],
        );
      },
      logOps: async (severity, kind, detail) => {
        await db.query(
          `INSERT INTO ops_events (client_id, severity, kind, detail) VALUES ($1, $2, $3, $4)`,
          [row.id, severity, kind, JSON.stringify(detail ?? {})],
        );
      },
    };

    await handleCallCompleted(deps, payload);
    return { processed: callId };
  },
});
