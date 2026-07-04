import { task, tasks } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { advanceChain, type EscalationHop } from "@hvac/shared-escalation";
import { sendTwilioSms } from "../src/twilio.js";

/**
 * The escalation chain walker (D8), shared by SMS and voice escalations.
 * Notifies the current hop, then re-schedules itself for that hop's timeout;
 * an acknowledged escalation stops the walk. Exhaustion alerts OPS_ALERT_CONTACT
 * — a P1 must never die silently on a silenced phone.
 */
export const escalationTimeout = task({
  id: "escalation-timeout",
  run: async (payload: { escalationId: string; expectedHop: number }) => {
    const db = opsPool();
    const res = await db.query(
      `SELECT e.id, e.client_id, e.caller_number, e.summary, e.chain, e.current_hop, e.status,
              c.company_name
         FROM escalations e JOIN clients c ON c.id = e.client_id
        WHERE e.id = $1`,
      [payload.escalationId],
    );
    const esc = res.rows[0];
    if (!esc) return { skipped: "escalation gone" };
    // A later hop already superseded this scheduled check (ack raced the timer).
    if (esc.current_hop !== payload.expectedHop) return { skipped: "hop advanced" };

    const chain = esc.chain as EscalationHop[];
    const action = advanceChain({ chain, currentHop: esc.current_hop, status: esc.status });

    if (action.action === "done") return { done: true };

    if (action.action === "exhausted") {
      await db.query(`UPDATE escalations SET status = 'exhausted' WHERE id = $1`, [esc.id]);
      const ops = process.env.OPS_ALERT_CONTACT;
      if (ops) {
        await sendTwilioSms(
          ops,
          `ALERT: ${esc.company_name} P1 escalation unanswered by full chain. Caller ${esc.caller_number}. Call them now.`,
        );
      }
      await db.query(
        `INSERT INTO ops_events (client_id, severity, kind, detail)
         VALUES ($1, 'error', 'escalation.exhausted', $2)`,
        [esc.client_id, JSON.stringify({ escalationId: esc.id })],
      );
      return { exhausted: true };
    }

    // Notify this hop and schedule the next check after its timeout.
    await sendTwilioSms(
      action.hop.phone,
      `${esc.company_name} EMERGENCY call-back needed: ${esc.caller_number}. "${String(esc.summary).slice(0, 120)}". Reply OK to acknowledge.`,
    );
    await db.query(`UPDATE escalations SET current_hop = $1 WHERE id = $2`, [
      action.hopIndex + 1,
      esc.id,
    ]);
    await tasks.trigger(
      "escalation-timeout",
      { escalationId: esc.id, expectedHop: action.hopIndex + 1 },
      { delay: `${action.hop.timeoutMinutes}m` },
    );
    return { notified: action.hop.label };
  },
});
