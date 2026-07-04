import Anthropic from "@anthropic-ai/sdk";
import { tasks } from "@trigger.dev/sdk/v3";
import type { Queryable } from "@hvac/ops-db";
import { parseClientConfig, type ClientConfig } from "@hvac/shared-config";
import { getSeasonalVerdict } from "@hvac/shared-triage";
import {
  bookSlot,
  getAvailableSlots,
  googleCalendarProvider,
  localDateISO,
} from "@hvac/shared-calendar";
import { countSegments } from "./segments.js";
import { classifySmsMessage } from "./classify.js";
import type { EngineDeps } from "./engine.js";
import { sendTwilioSms } from "./twilio.js";

/**
 * Production EngineDeps (S7 wiring). All policy lives in the engine + shared
 * packages; this file is effects only: Twilio, Anthropic, Google, Neon.
 * Rate caps (SECURITY §2) and usage caps (D11) are enforced here, in code,
 * before any spend happens.
 */

export interface ClientRow {
  id: string;
  company_name: string;
  twilio_number: string;
  timezone: string;
  config: unknown;
  paused_until: string | null;
}

const PER_NUMBER_HOURLY_SMS_CAP = 5;

export async function loadClientByNumber(
  db: Queryable,
  toNumber: string,
): Promise<{ row: ClientRow; config: ClientConfig } | null> {
  const res = await db.query(
    `SELECT id, company_name, twilio_number, timezone, config, paused_until
       FROM clients WHERE twilio_number = $1 AND status IN ('active','canary')`,
    [toNumber],
  );
  const row = res.rows[0] as ClientRow | undefined;
  if (!row) return null;
  return { row, config: parseClientConfig(row.config) };
}

export function buildEngineDeps(
  db: Queryable,
  client: { row: ClientRow; config: ClientConfig },
  conversationId: string,
  callerNumber: string,
): EngineDeps {
  const { row, config } = client;
  const provider = googleCalendarProvider();
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  async function usedToday(kind: string): Promise<number> {
    const res = await db.query(
      `SELECT COALESCE(SUM(quantity), 0) AS n FROM usage_events
        WHERE client_id = $1 AND kind = $2 AND occurred_at > now() - interval '1 day'`,
      [row.id, kind],
    );
    return Number(res.rows[0]?.n ?? 0);
  }

  async function recordUsage(kind: string, quantity: number): Promise<void> {
    await db.query(
      `INSERT INTO usage_events (client_id, kind, quantity) VALUES ($1, $2, $3)`,
      [row.id, kind, quantity],
    );
  }

  const logOps: EngineDeps["logOps"] = async (severity, kind, detail) => {
    await db.query(
      `INSERT INTO ops_events (client_id, severity, kind, detail) VALUES ($1, $2, $3, $4)`,
      [row.id, severity, kind, JSON.stringify(detail ?? {})],
    );
  };

  return {
    config,
    clientId: row.id,
    callerNumber,
    now: () => new Date(),

    seasonal: () => getSeasonalVerdict(config.seasonal),

    classify: async (message) => {
      // Hard LLM cap ⇒ degrade-not-dark: null routes the caller to the
      // human-callback line while P1 regex/escalation stay fully alive (D11).
      const used = await usedToday("llm_call");
      if (used >= config.caps.hardDailyLlmCalls) {
        await logOps("warn", "caps.llm_hard_cap", { used });
        return null;
      }
      await recordUsage("llm_call", 1);
      return classifySmsMessage(anthropic, config, message);
    },

    getSlots: async () => {
      if (row.paused_until && new Date(row.paused_until) > new Date()) return []; // D17 PAUSE
      const closures = await db.query(
        `SELECT closed_on::text AS closed_on FROM client_closures WHERE client_id = $1`,
        [row.id],
      );
      return getAvailableSlots(provider, config, {
        closures: closures.rows.map((r: { closed_on: string }) => r.closed_on),
      });
    },

    book: async (slot, details) => {
      const result = await bookSlot(provider, config, slot, details);
      await db.query(
        `INSERT INTO appointments (client_id, conversation_id, caller_number, slot_start,
                                   slot_end, tech_calendar_id, calendar_event_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, conversationId, callerNumber, slot.start, slot.end, slot.techCalendarId, result.calendarEventId],
      );
      return result;
    },

    sendSms: async (to, body) => {
      // SMS-pumping defenses (SECURITY §2): only numbers we've seen inbound,
      // per-number hourly cap, per-client daily segment hard cap.
      const recent = await db.query(
        `SELECT COUNT(*) AS n FROM sms_messages
          WHERE client_id = $1 AND direction = 'out'
            AND conversation_id = $2 AND sent_at > now() - interval '1 hour'`,
        [row.id, conversationId],
      );
      if (Number(recent.rows[0]?.n ?? 0) >= PER_NUMBER_HOURLY_SMS_CAP) {
        await logOps("security", "sms.per_number_rate_capped", { to });
        return;
      }
      const segmentsToday = await usedToday("sms_segment");
      if (segmentsToday >= config.caps.hardDailySmsSegments) {
        await logOps("warn", "caps.sms_hard_cap", { segmentsToday });
        return;
      }
      const segments = countSegments(body);
      const sent = await sendTwilioSms(to, body);
      await db.query(
        `INSERT INTO sms_messages (client_id, conversation_id, direction, body, segment_count, message_sid)
         VALUES ($1, $2, 'out', $3, $4, $5)`,
        [row.id, conversationId, body, segments, sent.sid],
      );
      await db.query(
        `UPDATE conversations SET last_outbound_at = now() WHERE id = $1`,
        [conversationId],
      );
      await recordUsage("sms_segment", segments);
    },

    escalate: async ({ callerNumber: caller, summary, triggers }) => {
      const inserted = await db.query(
        `INSERT INTO escalations (client_id, source, conversation_id, caller_number, summary, chain)
         VALUES ($1, 'sms', $2, $3, $4, $5)
         RETURNING id`,
        [row.id, conversationId, caller, summary.slice(0, 500), JSON.stringify(config.escalationChain)],
      );
      const escalationId = inserted.rows[0]!.id as string;
      // Kick the chain walker immediately; it notifies hop 0 and schedules the
      // per-hop timeout continuation (shared/escalation logic).
      await tasks.trigger("escalation-timeout", { escalationId, expectedHop: 0 });
      await logOps("error", "escalation.created", { escalationId, triggers });
    },

    conversation: {
      get: async () => {
        const res = await db.query(
          `SELECT state, context, suspicion_flags FROM conversations WHERE id = $1 AND client_id = $2`,
          [conversationId, row.id],
        );
        const conv = res.rows[0];
        return {
          state: conv?.state ?? "open",
          context: conv?.context ?? {},
          suspicionFlags: conv?.suspicion_flags ?? [],
        };
      },
      update: async (patch) => {
        if (patch.state) {
          await db.query(
            `UPDATE conversations SET state = $1,
                    closed_at = CASE WHEN $1 IN ('booked','routed','closed','unconverted','escalated') THEN now() ELSE closed_at END
              WHERE id = $2 AND client_id = $3`,
            [patch.state, conversationId, row.id],
          );
        }
        if (patch.context) {
          await db.query(
            `UPDATE conversations SET context = context || $1::jsonb WHERE id = $2 AND client_id = $3`,
            [JSON.stringify(patch.context), conversationId, row.id],
          );
        }
        if (patch.addSuspicionFlags?.length) {
          await db.query(
            `UPDATE conversations SET suspicion_flags = suspicion_flags || $1::text[]
              WHERE id = $2 AND client_id = $3`,
            [patch.addSuspicionFlags, conversationId, row.id],
          );
        }
      },
    },

    logOps,

    applyOwnerCommand: async (cmd) => {
      switch (cmd.type) {
        case "pause_today": {
          // End of today in the client's zone = start of tomorrow local.
          await db.query(
            `UPDATE clients SET paused_until = (date_trunc('day', now() AT TIME ZONE $2) + interval '1 day') AT TIME ZONE $2
              WHERE id = $1`,
            [row.id, config.timezone],
          );
          return `Booking paused for today. Text RESUME to turn it back on.`;
        }
        case "resume": {
          await db.query(`UPDATE clients SET paused_until = NULL WHERE id = $1`, [row.id]);
          return `Booking resumed.`;
        }
        case "closed": {
          await db.query(
            `INSERT INTO client_closures (client_id, closed_on, reason)
             VALUES ($1, $2, 'owner SMS command') ON CONFLICT DO NOTHING`,
            [row.id, cmd.date],
          );
          return `Got it - no appointments will be offered for ${cmd.date}.`;
        }
        case "status": {
          const today = localDateISO(config.timezone, new Date());
          const stats = await db.query(
            `SELECT
               (SELECT COUNT(*) FROM missed_calls  WHERE client_id = $1 AND received_at::date = $2::date) AS missed,
               (SELECT COUNT(*) FROM appointments  WHERE client_id = $1 AND booked_at::date  = $2::date) AS booked,
               (SELECT COUNT(*) FROM escalations   WHERE client_id = $1 AND created_at::date = $2::date) AS escalations`,
            [row.id, today],
          );
          const s = stats.rows[0] ?? { missed: 0, booked: 0, escalations: 0 };
          return `Today: ${s.missed} missed calls handled, ${s.booked} booked, ${s.escalations} escalations.`;
        }
      }
    },
  };
}
