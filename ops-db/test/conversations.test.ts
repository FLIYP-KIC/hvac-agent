import { describe, expect, test } from "vitest";
import { findOrCreateActiveConversation } from "../src/conversations.js";
import type { Queryable } from "../src/db.js";

type Captured = { text: string; params: unknown[] };

function capturingDb(results: Array<{ rows: unknown[]; rowCount: number }>): {
  db: Queryable;
  captured: Captured[];
} {
  const captured: Captured[] = [];
  let i = 0;
  return {
    captured,
    db: {
      query: async (text: string, params?: unknown[]) => {
        captured.push({ text, params: params ?? [] });
        const r = results[i] ?? { rows: [], rowCount: 0 };
        i++;
        return r;
      },
    },
  };
}

const existing = {
  id: "conv-1",
  client_id: "client-1",
  caller_number: "+16025550100",
  state: "open",
};

describe("findOrCreateActiveConversation (D14 — one active thread per client+caller)", () => {
  test("returns the existing open conversation instead of creating a second thread", async () => {
    const { db } = capturingDb([{ rows: [existing], rowCount: 1 }]);
    const conv = await findOrCreateActiveConversation(db, "client-1", "+16025550100");
    expect(conv.id).toBe("conv-1");
    expect(conv.created).toBe(false);
  });

  test("creates a conversation when none is active", async () => {
    const { db } = capturingDb([
      { rows: [], rowCount: 0 },
      { rows: [{ ...existing, id: "conv-2" }], rowCount: 1 },
    ]);
    const conv = await findOrCreateActiveConversation(db, "client-1", "+16025550100");
    expect(conv.id).toBe("conv-2");
    expect(conv.created).toBe(true);
  });

  test("every query it issues is scoped by client_id (SECURITY.md §1.4)", async () => {
    const { db, captured } = capturingDb([
      { rows: [], rowCount: 0 },
      { rows: [existing], rowCount: 1 },
    ]);
    await findOrCreateActiveConversation(db, "client-1", "+16025550100");
    for (const q of captured) {
      expect(q.params).toContain("client-1");
    }
  });
});
