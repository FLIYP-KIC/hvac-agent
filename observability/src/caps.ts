import type { ClientConfig } from "@hvac/shared-config";

/** Usage-cap status (D11): soft = alert only, hard = degrade-not-dark. */
export type CapStatus = "ok" | "soft" | "hard";

export function capStatus(
  used: { llmCalls: number; smsSegments: number },
  caps: ClientConfig["caps"],
): CapStatus {
  if (used.llmCalls >= caps.hardDailyLlmCalls || used.smsSegments >= caps.hardDailySmsSegments) {
    return "hard";
  }
  if (used.llmCalls >= caps.softDailyLlmCalls || used.smsSegments >= caps.softDailySmsSegments) {
    return "soft";
  }
  return "ok";
}
