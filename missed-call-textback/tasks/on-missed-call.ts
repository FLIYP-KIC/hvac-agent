import { task, tasks } from "@trigger.dev/sdk/v3";
import { findOrCreateActiveConversation, opsPool, recordWebhookEvent } from "@hvac/ops-db";
import { buildEngineDeps, loadClientByNumber } from "../src/deps.js";
import { handleMissedCall } from "../src/engine.js";

/**
 * Fires on Twilio no-answer/busy/failed (Stage A) or DR ping (Stage B) via the
 * gateway. Opener within seconds; one conversation per (client, caller); nudge
 * scheduled per client config. Idempotent by CallSid (D14).
 */
export const onMissedCall = task({
  id: "on-missed-call",
  run: async (payload: {
    callSid: string;
    from: string;
    to: string;
    callStatus: string;
    source: "dial-status" | "dr" | "voice-unresolved";
  }) => {
    const db = opsPool();

    const firstTime = await recordWebhookEvent(db, "twilio.call-status", payload.callSid);
    if (!firstTime) return { skipped: "duplicate webhook" };

    const client = await loadClientByNumber(db, payload.to);
    if (!client) return { skipped: `no active client for ${payload.to}` };

    const conversation = await findOrCreateActiveConversation(
      db,
      client.row.id,
      payload.from,
    );

    await db.query(
      `INSERT INTO missed_calls (client_id, conversation_id, caller_number, call_sid)
       VALUES ($1, $2, $3, $4) ON CONFLICT (call_sid) DO NOTHING`,
      [client.row.id, conversation.id, payload.from, payload.callSid],
    );

    const deps = buildEngineDeps(db, client, conversation.id, payload.from);
    await handleMissedCall(deps, { newConversation: conversation.created });

    if (conversation.created) {
      await tasks.trigger(
        "follow-up-nudge",
        { conversationId: conversation.id, clientNumber: payload.to, callerNumber: payload.from },
        { delay: `${client.config.nudge.waitMinutes}m` },
      );
    }
    return { conversationId: conversation.id, opened: conversation.created };
  },
});
