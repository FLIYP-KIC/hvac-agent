export type Tier = "P1" | "P2" | "P3" | "P4";

const RANK: Record<Tier, number> = { P1: 1, P2: 2, P3: 3, P4: 4 };

/** Lower rank = more urgent. */
export function moreUrgent(a: Tier, b: Tier): Tier {
  return RANK[a] <= RANK[b] ? a : b;
}

/**
 * finalTier = max(urgency of regex verdict, urgency of model verdict).
 * The regex is a FLOOR: a model can escalate beyond it but never talk a matched
 * P1 down — and a matched P1 stands even if the model call failed entirely.
 * Both null ⇒ null: downstream takes the human-callback fallback, never a guess.
 */
export function applyTierFloor(regexTier: Tier | null, modelTier: Tier | null): Tier | null {
  if (regexTier && modelTier) return moreUrgent(regexTier, modelTier);
  return regexTier ?? modelTier;
}
