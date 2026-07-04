import type { Queryable } from "./db.js";

export interface Conversation {
  id: string;
  client_id: string;
  caller_number: string;
  state: string;
  created: boolean;
}

const ACTIVE_STATES = ["open", "awaiting_reply"];

/**
 * One active conversation per (client_id, caller_number) — D14. A second missed
 * call from the same number within an active thread joins that thread instead of
 * spawning a parallel one (which would double-text the caller).
 */
export async function findOrCreateActiveConversation(
  db: Queryable,
  clientId: string,
  callerNumber: string,
): Promise<Conversation> {
  const existing = await db.query(
    `SELECT id, client_id, caller_number, state
       FROM conversations
      WHERE client_id = $1 AND caller_number = $2 AND state = ANY($3)
      ORDER BY opened_at DESC
      LIMIT 1`,
    [clientId, callerNumber, ACTIVE_STATES],
  );
  const found = existing.rows[0];
  if (found) return { ...found, created: false };

  const inserted = await db.query(
    `INSERT INTO conversations (client_id, caller_number, state)
     VALUES ($1, $2, 'open')
     ON CONFLICT (client_id, caller_number) WHERE state IN ('open','awaiting_reply')
       DO NOTHING
     RETURNING id, client_id, caller_number, state`,
    [clientId, callerNumber],
  );
  const row = inserted.rows[0];
  if (row) return { ...row, created: true };

  // Lost a race with a concurrent insert — fetch the winner.
  const winner = await db.query(
    `SELECT id, client_id, caller_number, state
       FROM conversations
      WHERE client_id = $1 AND caller_number = $2 AND state = ANY($3)
      ORDER BY opened_at DESC
      LIMIT 1`,
    [clientId, callerNumber, ACTIVE_STATES],
  );
  const raced = winner.rows[0];
  if (!raced) throw new Error("conversation insert raced but no active row found");
  return { ...raced, created: false };
}
