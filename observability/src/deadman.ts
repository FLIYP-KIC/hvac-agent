import type { ClientConfig } from "@hvac/shared-config";
import { isOpenAt } from "@hvac/shared-calendar";

/**
 * Dead-man's switch verdict (OBSERVABILITY layer 1). Pure: the task supplies
 * the event count and the running silent-window counter; this decides whether
 * silence is suspicious. Two consecutive silent windows DURING business hours
 * ⇒ alert. Outside hours the counter freezes — overnight silence is normal.
 */
export interface DeadmanInput {
  config: ClientConfig;
  now: Date;
  eventsInWindow: number;
  previousSilentWindows: number;
}

export interface DeadmanVerdict {
  alert: boolean;
  silentWindows: number;
  reason?: string;
}

const ALERT_AFTER_SILENT_WINDOWS = 2;

export function deadmanVerdict(input: DeadmanInput): DeadmanVerdict {
  if (input.eventsInWindow > 0) {
    return { alert: false, silentWindows: 0 };
  }
  if (!isOpenAt(input.config, input.now)) {
    return { alert: false, silentWindows: input.previousSilentWindows };
  }
  const silentWindows = input.previousSilentWindows + 1;
  if (silentWindows >= ALERT_AFTER_SILENT_WINDOWS) {
    return {
      alert: true,
      silentWindows,
      reason: `no events for ${silentWindows} consecutive business-hour windows`,
    };
  }
  return { alert: false, silentWindows };
}
