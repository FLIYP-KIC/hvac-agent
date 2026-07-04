import { task } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { buildEngineDeps, loadClientByNumber } from "../src/deps.js";
import { handleNudge } from "../src/engine.js";

/**
 * Scheduled by on-missed-call after the client's configured wait window.
 * Exactly one nudge ever (TASKS §3); silence after that — the conversation is
 * logged as unconverted.
 */
export const followUpNudge = task({
  id: "follow-up-nudge",
  run: async (payload: { conversationId: string; clientNumber: string; callerNumber: string }) => {
    const db = opsPool();
    const client = await loadClientByNumber(db, payload.clientNumber);
    if (!client) return { skipped: "client gone" };

    const res = await db.query(
      `SELECT state, nudge_sent, last_inbound_at, last_outbound_at
         FROM conversations WHERE id = $1 AND client_id = $2`,
      [payload.conversationId, client.row.id],
    );
    const conv = res.rows[0];
    if (!conv) return { skipped: "conversation gone" };

    const deps = buildEngineDeps(db, client, payload.conversationId, payload.callerNumber);
    const fired = await handleNudge(deps, {
      nudgeSent: conv.nudge_sent,
      lastInboundAt: conv.last_inbound_at ? new Date(conv.last_inbound_at) : null,
      lastOutboundAt: conv.last_outbound_at ? new Date(conv.last_outbound_at) : null,
    });

    if (fired) {
      await db.query(`UPDATE conversations SET nudge_sent = true WHERE id = $1`, [
        payload.conversationId,
      ]);
    } else if (conv.state === "open" || conv.state === "awaiting_reply") {
      // Caller went quiet and the nudge window already passed once: close out.
      await db.query(
        `UPDATE conversations SET state = 'unconverted', closed_at = now()
          WHERE id = $1 AND state IN ('open','awaiting_reply') AND nudge_sent = true`,
        [payload.conversationId],
      );
    }
    return { fired };
  },
});
