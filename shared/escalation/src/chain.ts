/**
 * P1 escalation chain walker (D8) — shared by voice-agent and missed-call-textback
 * (the two systems may not import each other; this is part of the thin shared
 * surface). Pure logic only; notification sending is each system's wiring.
 */
export interface EscalationHop {
  label: string;
  phone: string;
  timeoutMinutes: number;
}

export interface EscalationState {
  chain: EscalationHop[];
  currentHop: number;
  status: "pending" | "acknowledged" | "exhausted" | "auto_booked";
}

export type ChainAction =
  | { action: "notify"; hop: EscalationHop; hopIndex: number }
  | { action: "exhausted" }
  | { action: "done" };

export function advanceChain(state: EscalationState): ChainAction {
  if (state.status !== "pending") return { action: "done" };
  const hop = state.chain[state.currentHop];
  if (!hop) return { action: "exhausted" };
  return { action: "notify", hop, hopIndex: state.currentHop };
}

/** Total minutes across all hops — the basis of "someone will call you within X minutes". */
export function chainTotalMinutes(chain: EscalationHop[]): number {
  return chain.reduce((sum, hop) => sum + hop.timeoutMinutes, 0);
}
