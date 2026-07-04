/**
 * Retention windows (SECURITY §3 / D10). Recordings live in Retell and are
 * capped there to 30 days (MANUAL_SETUP A8 note); everything below is ours.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionCutoffs {
  /** calls.transcript nulled before this instant (90d). */
  transcripts: Date;
  /** sms_messages.body redacted before this instant (90d). */
  smsBodies: Date;
  /** usage_events + ops_events deleted before this instant (13mo). */
  usageAndOps: Date;
  /** appointments deleted before this instant (24mo). */
  appointments: Date;
}

export function retentionCutoffs(now: Date): RetentionCutoffs {
  return {
    transcripts: new Date(now.getTime() - 90 * DAY_MS),
    smsBodies: new Date(now.getTime() - 90 * DAY_MS),
    usageAndOps: new Date(now.getTime() - 396 * DAY_MS), // ~13 months
    appointments: new Date(now.getTime() - 730 * DAY_MS), // 24 months
  };
}
