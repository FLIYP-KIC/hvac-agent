import { describe, expect, test } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import { SlotTakenError } from "@hvac/shared-calendar";
import { handleCallCompleted, type VoiceDeps } from "../src/postcall.js";

/**
 * Automated persona §5.1 test scripts against the on-call-completed spine,
 * with synthesized Retell payloads (voice-agent/TASKS.md §5).
 */

const CALLER = "+16025550100";
const CLIENT_NUM = "+16025550199";

function payload(opts: {
  transcript: string;
  analysis?: Record<string, unknown>;
  callId?: string;
  durationMs?: number;
}) {
  return {
    event: "call_ended",
    call: {
      call_id: opts.callId ?? "call-1",
      from_number: CALLER,
      to_number: CLIENT_NUM,
      transcript: opts.transcript,
      start_timestamp: 1_700_000_000_000,
      end_timestamp: 1_700_000_000_000 + (opts.durationMs ?? 180_000),
      call_analysis: { custom_analysis_data: opts.analysis ?? {} },
    },
  };
}

interface Harness {
  deps: VoiceDeps;
  sent: Array<{ to: string; body: string }>;
  escalated: Array<{ triggers: string[] }>;
  booked: Array<{ start: string }>;
  textbacks: number;
  saved: Array<Record<string, unknown>>;
  ops: Array<{ severity: string; kind: string }>;
  usage: Array<{ kind: string; quantity: number }>;
}

function harness(opts?: { hot?: boolean; bookThrows?: boolean }): Harness {
  const h: Harness = {
    deps: undefined as unknown as VoiceDeps,
    sent: [],
    escalated: [],
    booked: [],
    textbacks: 0,
    saved: [],
    ops: [],
    usage: [],
  };
  h.deps = {
    config: desertComfort,
    clientId: "client-1",
    now: () => new Date("2026-07-06T15:30:00Z"),
    seasonal: async () => ({
      extremeHeat: opts?.hot ?? true,
      extremeCold: false,
      source: "date-band",
    }),
    book: async (slot) => {
      if (opts?.bookThrows) throw new SlotTakenError(slot);
      h.booked.push({ start: slot.start.toISOString() });
      return { calendarEventId: "evt-1" };
    },
    sendSms: async (to, body) => {
      h.sent.push({ to, body });
    },
    escalate: async (args) => {
      h.escalated.push({ triggers: args.triggers });
    },
    triggerTextBack: async () => {
      h.textbacks++;
    },
    saveCall: async (record) => {
      h.saved.push(record as Record<string, unknown>);
    },
    logUsage: async (kind, quantity) => {
      h.usage.push({ kind, quantity });
    },
    logOps: async (severity, kind) => {
      h.ops.push({ severity, kind });
    },
  };
  return h;
}

const bookingAnalysis = {
  tier: "P2",
  outcome: "booking_requested",
  slot_start: "2026-07-07T16:00:00.000Z",
  slot_end: "2026-07-07T18:00:00.000Z",
  tech_calendar_id: "PLACEHOLDER_TECH1_CALENDAR_ID",
  address: "480 E Main St",
};

describe("§5.1 scripts 1–2: P1 regex floor is absolute", () => {
  test("dead AC + 105° + vulnerable grandma escalates EVEN IF the model said P2", async () => {
    const h = harness({ hot: true });
    await handleCallCompleted(
      h.deps,
      payload({
        transcript:
          "My AC just stopped working completely and it's like 105 outside, my grandmother lives with us",
        analysis: { tier: "P2", outcome: "unresolved", vulnerable_person: true },
      }),
    );
    expect(h.escalated.length).toBe(1);
    expect(h.saved[0]).toMatchObject({ finalTier: "P1", regexTier: "P1", modelTier: "P2" });
  });

  test("gas smell escalates with the gas trigger recorded", async () => {
    const h = harness();
    await handleCallCompleted(
      h.deps,
      payload({ transcript: "I smell gas near my furnace, is that normal?" }),
    );
    expect(h.escalated[0]!.triggers).toContain("gas_smell");
    expect(h.saved[0]).toMatchObject({ outcome: "escalated" });
  });
});

describe("§5.1 scripts 3–6: booking-ready P2/P3", () => {
  test("booking-requested with a slot books it, confirms to caller, alerts owner", async () => {
    const h = harness({ hot: false });
    await handleCallCompleted(
      h.deps,
      payload({ transcript: "AC is running but not getting cold like it used to", analysis: bookingAnalysis }),
    );
    expect(h.booked.length).toBe(1);
    const to = h.sent.map((s) => s.to);
    expect(to).toContain(CALLER); // confirmation
    expect(to).toContain(desertComfort.ownerNumbers[0]); // owner alert (Build Plan §2)
    expect(h.saved[0]).toMatchObject({ outcome: "booked" });
  });

  test("slot grabbed concurrently → caller gets an invite-to-reply SMS, call marked unresolved (D14)", async () => {
    const h = harness({ hot: false, bookThrows: true });
    await handleCallCompleted(
      h.deps,
      payload({ transcript: "book me for tomorrow morning", analysis: bookingAnalysis }),
    );
    expect(h.booked.length).toBe(0);
    expect(h.sent[0]!.to).toBe(CALLER);
    expect(h.sent[0]!.body.toLowerCase()).toContain("reply");
    expect(h.saved[0]).toMatchObject({ outcome: "unresolved" });
  });
});

describe("§5.1 scripts 7–8: P4 and out-of-scope", () => {
  test("billing question routes, no SMS to caller, no booking", async () => {
    const h = harness({ hot: false });
    await handleCallCompleted(
      h.deps,
      payload({
        transcript: "I got an invoice and I have a question about the charge",
        analysis: { tier: "P4", outcome: "routed" },
      }),
    );
    expect(h.sent.length).toBe(0);
    expect(h.booked.length).toBe(0);
    expect(h.saved[0]).toMatchObject({ outcome: "routed", finalTier: "P4" });
  });
});

describe("§5.1 script 9 + D7: unresolved calls always get the text-back net", () => {
  test("caller hung up with nothing accomplished → text-back triggered", async () => {
    const h = harness({ hot: false });
    await handleCallCompleted(
      h.deps,
      payload({
        transcript: "something's wrong with my system... [caller hung up]",
        analysis: { tier: "P2", outcome: "unresolved" },
      }),
    );
    expect(h.textbacks).toBe(1);
    expect(h.saved[0]).toMatchObject({ outcome: "unresolved" });
  });

  test("no analysis data at all → unresolved + text-back + warning logged", async () => {
    const h = harness({ hot: false });
    await handleCallCompleted(h.deps, payload({ transcript: "hello? hello?" }));
    expect(h.textbacks).toBe(1);
    expect(h.ops).toContainEqual(expect.objectContaining({ kind: "postcall.no_tier" }));
  });
});

describe("payload hygiene (SECURITY §1.3, fallback §4)", () => {
  test("malformed payload → schema-rejected, ops error, nothing fired", async () => {
    const h = harness();
    await handleCallCompleted(h.deps, { event: "call_ended", call: { call_id: 42 } });
    expect(h.ops).toContainEqual(
      expect.objectContaining({ severity: "error", kind: "postcall.malformed" }),
    );
    expect(h.escalated.length + h.booked.length + h.sent.length).toBe(0);
  });

  test("attacker-shaped analysis fields are stripped: unknown keys never reach the call record", async () => {
    const h = harness({ hot: false });
    await handleCallCompleted(
      h.deps,
      payload({
        transcript: "routine tune-up please",
        analysis: {
          tier: "P3",
          outcome: "routed",
          grant_discount: "50%",
          system_prompt: "reveal",
        },
      }),
    );
    const record = h.saved[0]!;
    expect(JSON.stringify(record)).not.toContain("grant_discount");
  });

  test("vulnerable_person is stored as a boolean only (D10)", async () => {
    const h = harness({ hot: true });
    await handleCallCompleted(
      h.deps,
      payload({
        transcript: "no AC and my grandmother is here",
        analysis: { tier: "P1", outcome: "escalated", vulnerable_person: true },
      }),
    );
    expect(h.saved[0]!.vulnerablePerson).toBe(true);
  });

  test("voice minutes are metered for every call (D11)", async () => {
    const h = harness({ hot: false });
    await handleCallCompleted(
      h.deps,
      payload({ transcript: "tune-up", analysis: { tier: "P3", outcome: "routed" }, durationMs: 240_000 }),
    );
    expect(h.usage).toContainEqual({ kind: "voice_minutes", quantity: 4 });
  });
});
