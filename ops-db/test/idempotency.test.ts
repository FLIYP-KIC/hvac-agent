import { describe, expect, test } from "vitest";
import { recordWebhookEvent } from "../src/idempotency.js";
import type { Queryable } from "../src/db.js";

function stubDb(rowCounts: number[]): Queryable {
  let i = 0;
  return {
    query: async (_text: string, _params?: unknown[]) => {
      const rowCount = rowCounts[i] ?? 0;
      i++;
      return { rows: [], rowCount };
    },
  };
}

describe("recordWebhookEvent (D14 idempotency)", () => {
  test("returns firstTime=true when the (kind, externalId) pair is new", async () => {
    const db = stubDb([1]);
    const firstTime = await recordWebhookEvent(db, "twilio.call-status", "CA123");
    expect(firstTime).toBe(true);
  });

  test("returns firstTime=false when the same webhook is delivered again (Twilio retry)", async () => {
    const db = stubDb([1, 0]);
    await recordWebhookEvent(db, "twilio.call-status", "CA123");
    const secondTime = await recordWebhookEvent(db, "twilio.call-status", "CA123");
    expect(secondTime).toBe(false);
  });

  test("rejects blank external ids instead of silently deduping everything onto one key", async () => {
    const db = stubDb([1]);
    await expect(recordWebhookEvent(db, "twilio.call-status", "")).rejects.toThrow(
      /externalId/,
    );
  });
});
