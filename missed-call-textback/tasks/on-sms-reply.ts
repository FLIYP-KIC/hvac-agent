import { task } from "@trigger.dev/sdk/v3";
import { findOrCreateActiveConversation, opsPool, recordWebhookEvent } from "@hvac/ops-db";
import { countSegments } from "../src/segments.js";
import { buildEngineDeps, loadClientByNumber } from "../src/deps.js";
import { handleInboundSms } from "../src/engine.js";

/**
 * Inbound SMS via the gateway (signature already validated). Records the
 * message, then runs the conversation engine: owner commands → opt-out →
 * deterministic P1 → slot pick → classification. Idempotent by MessageSid.
 */
export const onSmsReply = task({
  id: "on-sms-reply",
  run: async (payload: { messageSid: string; from: string; to: string; body: string }) => {
    const db = opsPool();

    const firstTime = await recordWebhookEvent(db, "twilio.sms", payload.messageSid);
    if (!firstTime) return { skipped: "duplicate webhook" };

    const client = await loadClientByNumber(db, payload.to);
    if (!client) return { skipped: `no active client for ${payload.to}` };

    const conversation = await findOrCreateActiveConversation(db, client.row.id, payload.from);

    await db.query(
      `INSERT INTO sms_messages (client_id, conversation_id, direction, body, segment_count, message_sid)
       VALUES ($1, $2, 'in', $3, $4, $5) ON CONFLICT (message_sid) DO NOTHING`,
      [client.row.id, conversation.id, payload.body, countSegments(payload.body), payload.messageSid],
    );
    await db.query(`UPDATE conversations SET last_inbound_at = now() WHERE id = $1`, [
      conversation.id,
    ]);

    const deps = buildEngineDeps(db, client, conversation.id, payload.from);
    await handleInboundSms(deps, { body: payload.body, from: payload.from });
    return { conversationId: conversation.id };
  },
});
