import { describe, expect, test } from "vitest";
import { advanceChain, chainTotalMinutes, type EscalationState } from "../src/chain.js";

const chain = [
  { label: "on-call tech", phone: "+16025550111", timeoutMinutes: 5 },
  { label: "owner", phone: "+16025550112", timeoutMinutes: 5 },
];

describe("escalation chain walker (D8)", () => {
  test("starts at hop 0", () => {
    const s: EscalationState = { chain, currentHop: 0, status: "pending" };
    expect(advanceChain(s)).toEqual({ action: "notify", hop: chain[0], hopIndex: 0 });
  });

  test("timeout advances to the next hop", () => {
    const s: EscalationState = { chain, currentHop: 1, status: "pending" };
    expect(advanceChain(s)).toEqual({ action: "notify", hop: chain[1], hopIndex: 1 });
  });

  test("exhausted after the last hop times out", () => {
    const s: EscalationState = { chain, currentHop: 2, status: "pending" };
    expect(advanceChain(s)).toEqual({ action: "exhausted" });
  });

  test("acknowledged chains never advance — no more texts once a human owns it", () => {
    const s: EscalationState = { chain, currentHop: 1, status: "acknowledged" };
    expect(advanceChain(s)).toEqual({ action: "done" });
  });

  test("chainTotalMinutes drives the caller-facing 'call you within X minutes' promise", () => {
    expect(chainTotalMinutes(chain)).toBe(10);
  });
});
