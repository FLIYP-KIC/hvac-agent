import { z } from "zod";
import type { ClientConfig } from "@hvac/shared-config";
import { detectP1, applyTierFloor, type SeasonalVerdict, type Tier } from "@hvac/shared-triage";
import { SlotTakenError, smsSlotLabel, type Slot } from "@hvac/shared-calendar";

/**
 * The on-call-completed spine (voice-agent/TASKS.md Phase V2). Every call ends
 * here. The webhook payload is schema-validated, the transcript gets the
 * deterministic P1 re-check, and every branch ends in a typed, code-driven
 * action — the model narrates nothing into existence (SECURITY §1.3).
 */

/** Closed contract mirroring agent.ts post_call_analysis_data. Unknown keys stripped. */
const AnalysisSchema = z
  .object({
    tier: z.enum(["P1", "P2", "P3", "P4"]).optional(),
    outcome: z
      .enum(["booking_requested", "escalated", "routed", "transferred", "unresolved"])
      .optional(),
    slot_start: z.string().optional(),
    slot_end: z.string().optional(),
    tech_calendar_id: z.string().optional(),
    name: z.string().optional(),
    address: z.string().optional(),
    symptom: z.string().optional(),
    vulnerable_person: z.boolean().optional(),
  })
  .strip();

const RetellPayloadSchema = z.object({
  event: z.string(),
  call: z.object({
    call_id: z.string(),
    from_number: z.string().optional(),
    to_number: z.string().optional(),
    transcript: z.string().default(""),
    start_timestamp: z.number().optional(),
    end_timestamp: z.number().optional(),
    recording_url: z.string().optional(),
    call_analysis: z
      .object({ custom_analysis_data: z.unknown().optional() })
      .optional(),
  }),
});

export interface CallRecord {
  retellCallId: string;
  callerNumber: string | null;
  transcript: string;
  modelTier: Tier | null;
  regexTier: Tier | null;
  finalTier: Tier | null;
  outcome: "booked" | "escalated" | "routed" | "transferred" | "unresolved";
  vulnerablePerson: boolean | null;
  recordingUrl: string | null;
}

export interface VoiceDeps {
  config: ClientConfig;
  clientId: string;
  now(): Date;
  seasonal(): Promise<SeasonalVerdict>;
  book(
    slot: Slot,
    details: { summary: string; description: string; callerNumber: string },
  ): Promise<{ calendarEventId: string }>;
  sendSms(to: string, body: string): Promise<void>;
  escalate(args: { callerNumber: string; summary: string; triggers: string[] }): Promise<void>;
  /** D7 net: hand unresolved callers to the text-back system (via its task, never an import). */
  triggerTextBack(args: { callId: string; from: string; to: string }): Promise<void>;
  saveCall(record: CallRecord): Promise<void>;
  logUsage(kind: "voice_minutes", quantity: number): Promise<void>;
  logOps(severity: "info" | "warn" | "error" | "security", kind: string, detail?: unknown): Promise<void>;
}

export async function handleCallCompleted(deps: VoiceDeps, raw: unknown): Promise<void> {
  const parsed = RetellPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    await deps.logOps("error", "postcall.malformed", { issues: parsed.error.issues.slice(0, 5) });
    return;
  }
  const call = parsed.data.call;
  const caller = call.from_number ?? null;

  const analysisParsed = AnalysisSchema.safeParse(call.call_analysis?.custom_analysis_data ?? {});
  const analysis = analysisParsed.success ? analysisParsed.data : {};
  if (!analysisParsed.success) {
    await deps.logOps("warn", "postcall.analysis_rejected", {});
  }

  if (call.start_timestamp && call.end_timestamp && call.end_timestamp > call.start_timestamp) {
    const minutes = Math.ceil((call.end_timestamp - call.start_timestamp) / 60_000);
    await deps.logUsage("voice_minutes", minutes);
  }

  // Deterministic P1 re-check over the transcript — the regex verdict is a
  // floor the model cannot lower, in either direction (SECURITY §1.1).
  const seasonal = await deps.seasonal();
  const det = detectP1(call.transcript, seasonal);
  const regexTier: Tier | null = det.match ? "P1" : null;
  const modelTier: Tier | null = analysis.tier ?? null;
  const finalTier = applyTierFloor(regexTier, modelTier);

  const base = {
    retellCallId: call.call_id,
    callerNumber: caller,
    transcript: call.transcript,
    modelTier,
    regexTier,
    finalTier,
    vulnerablePerson: analysis.vulnerable_person ?? null, // boolean only, ever (D10)
    recordingUrl: call.recording_url ?? null,
  };

  if (finalTier === "P1") {
    await deps.escalate({
      callerNumber: caller ?? "unknown",
      summary: analysis.symptom ?? call.transcript.slice(0, 200),
      triggers: det.triggers,
    });
    await deps.saveCall({ ...base, outcome: "escalated" });
    return;
  }

  if (
    analysis.outcome === "booking_requested" &&
    analysis.slot_start &&
    analysis.slot_end &&
    analysis.tech_calendar_id &&
    caller
  ) {
    const slot: Slot = {
      start: new Date(analysis.slot_start),
      end: new Date(analysis.slot_end),
      techCalendarId: analysis.tech_calendar_id,
    };
    const label = smsSlotLabel(slot, deps.config.timezone, deps.now());
    try {
      await deps.book(slot, {
        summary: `HVAC service — booked by ${deps.config.agentName} (voice)`,
        description: `Caller: ${caller}${analysis.address ? ` — ${analysis.address}` : ""}`,
        callerNumber: caller,
      });
      await deps.sendSms(
        caller,
        `You're booked for ${label} at ${analysis.address ?? "the address we have on file"}. We'll text a reminder before the tech heads out.`,
      );
      const owner = deps.config.ownerNumbers[0];
      if (owner) {
        await deps.sendSms(
          owner,
          `New job booked by ${deps.config.agentName}: ${label}, caller ${caller}.`,
        );
      }
      await deps.saveCall({ ...base, outcome: "booked" });
    } catch (error) {
      if (error instanceof SlotTakenError) {
        await deps.logOps("info", "postcall.slot_taken", {});
        await deps.sendSms(
          caller,
          `That window just filled up. Reply here and I'll get you fresh times right away.`,
        );
        await deps.saveCall({ ...base, outcome: "unresolved" });
      } else {
        throw error;
      }
    }
    return;
  }

  if (analysis.outcome === "transferred") {
    await deps.saveCall({ ...base, outcome: "transferred" });
    return;
  }

  if (finalTier === "P4") {
    await deps.saveCall({ ...base, outcome: "routed" });
    return;
  }

  // P2/P3 with no booking, or no tier at all: the caller left with nothing —
  // that's exactly who the text-back net exists for (D7).
  if (!finalTier) {
    await deps.logOps("warn", "postcall.no_tier", { callId: call.call_id });
  }
  if (caller && call.to_number) {
    await deps.triggerTextBack({ callId: call.call_id, from: caller, to: call.to_number });
  }
  await deps.saveCall({ ...base, outcome: "unresolved" });
}
