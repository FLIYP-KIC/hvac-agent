import type { Queryable } from "./db.js";

/**
 * Idempotency ledger (D14). Records that a webhook was processed, keyed on
 * (kind, externalId) — e.g. ("twilio.call-status", CallSid). Returns true only
 * the first time; Twilio/Retell retries return false and the caller skips work.
 */
export async function recordWebhookEvent(
  db: Queryable,
  kind: string,
  externalId: string,
): Promise<boolean> {
  if (!externalId.trim()) {
    throw new Error("recordWebhookEvent: externalId must be non-empty");
  }
  const result = await db.query(
    `INSERT INTO webhook_events (kind, external_id)
     VALUES ($1, $2)
     ON CONFLICT (kind, external_id) DO NOTHING`,
    [kind, externalId],
  );
  return (result.rowCount ?? 0) > 0;
}
