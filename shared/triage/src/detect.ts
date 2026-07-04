import { P1_TRIGGERS } from "./triggers.js";

export interface SeasonalVerdict {
  extremeHeat: boolean;
  extremeCold: boolean;
  source: "nws" | "open-meteo" | "date-band";
}

export interface P1Detection {
  match: boolean;
  triggers: string[];
}

/**
 * The deterministic P1 check. Runs before any LLM call on every inbound message
 * and over every completed-call transcript. Pure function of (text, seasonal
 * context) — nothing the caller *says about the system* can disarm it, and no
 * model verdict can override a match (SECURITY.md §1.1).
 */
export function detectP1(text: string, seasonal: SeasonalVerdict): P1Detection {
  const triggers: string[] = [];
  for (const trigger of P1_TRIGGERS) {
    if (trigger.seasonal === "heat" && !seasonal.extremeHeat) continue;
    if (trigger.seasonal === "cold" && !seasonal.extremeCold) continue;
    if (trigger.patterns.some((p) => p.test(text))) triggers.push(trigger.id);
  }
  return { match: triggers.length > 0, triggers };
}
