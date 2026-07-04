import { afterEach, describe, expect, test, vi } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import { getSeasonalVerdict, detectP1 } from "@hvac/shared-triage";
import {
  classifySmsMessage,
  handleInboundSms,
  type AnthropicLike,
  type Classification,
  type EngineDeps,
} from "@hvac/missed-call-textback";

/**
 * S11 fallback suite (kickoff Step 2): every external dependency failure has a
 * DEFINED behavior — never a silent drop, never a guess. Asserts behaviors,
 * not just caught exceptions.
 */

const CALLER = "+16025550100";

function engineHarness(overrides: Partial<EngineDeps>): {
  deps: EngineDeps;
  sent: string[];
  escalations: number[];
  ops: string[];
} {
  const sent: string[] = [];
  const escalations: number[] = [];
  const ops: string[] = [];
  const conv = { state: "open", context: {} as Record<string, unknown>, suspicionFlags: [] as string[] };
  const deps: EngineDeps = {
    config: desertComfort,
    clientId: "client-1",
    callerNumber: CALLER,
    now: () => new Date("2026-07-06T15:30:00Z"),
    seasonal: async () => ({ extremeHeat: false, extremeCold: false, source: "date-band" }),
    classify: async () =>
      ({
        tier: "P2",
        extracted: {},
        needs_clarification: false,
        suspicion_flags: [],
      }) satisfies Classification,
    getSlots: async () => [
      {
        start: new Date("2026-07-07T16:00:00Z"),
        end: new Date("2026-07-07T18:00:00Z"),
        techCalendarId: "cal-1",
      },
    ],
    book: async () => ({ calendarEventId: "evt" }),
    sendSms: async (_to, body) => {
      sent.push(body);
    },
    escalate: async () => {
      escalations.push(1);
    },
    conversation: {
      get: async () => ({ ...conv }),
      update: async (patch) => {
        if (patch.state) conv.state = patch.state;
        if (patch.context) conv.context = { ...conv.context, ...patch.context };
      },
    },
    logOps: async (_sev, kind) => {
      ops.push(kind);
    },
    applyOwnerCommand: async () => "ok",
    ...overrides,
  };
  return { deps, sent, escalations, ops };
}

describe("Anthropic API failure modes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("API error ⇒ classify null ⇒ human-callback line, never a dropped caller", async () => {
    const broken: AnthropicLike = {
      messages: {
        create: async () => {
          throw new Error("529 overloaded");
        },
      },
    };
    expect(await classifySmsMessage(broken, desertComfort, "AC acting weird")).toBeNull();
  });

  test("API hang ⇒ 10s timeout ⇒ null (never blocks the conversation forever)", async () => {
    vi.useFakeTimers();
    const hanging: AnthropicLike = {
      messages: { create: () => new Promise(() => {}) },
    };
    const pending = classifySmsMessage(hanging, desertComfort, "hello");
    await vi.advanceTimersByTimeAsync(10_500);
    expect(await pending).toBeNull();
  });

  test("classification failure still ends with the caller told a human will call", async () => {
    const h = engineHarness({ classify: async () => null });
    await handleInboundSms(h.deps, { body: "AC making a weird noise" });
    expect(h.sent.length).toBe(1);
    expect(h.sent[0]!.toLowerCase()).toContain("call you");
    expect(h.ops).toContain("classify.failed");
  });
});

describe("Google Calendar down (SECURITY §4)", () => {
  test("getSlots throwing ⇒ human-callback message + error logged, no crash, no guess", async () => {
    const h = engineHarness({
      getSlots: async () => {
        throw new Error("googleapis 503");
      },
    });
    await handleInboundSms(h.deps, { body: "AC running but not cold" });
    expect(h.sent.length).toBe(1);
    expect(h.sent[0]!.toLowerCase()).toContain("call you");
    expect(h.ops).toContain("calendar.failed");
  });

  test("book throwing a non-race error ⇒ same fallback, booking never fabricated", async () => {
    const h = engineHarness({
      book: async () => {
        throw new Error("googleapis 500");
      },
    });
    // Pre-seed an offered slot then pick it.
    await handleInboundSms(h.deps, { body: "AC not cold" }); // offers slots
    await handleInboundSms(h.deps, { body: "1" }); // picks — booking explodes
    const last = h.sent[h.sent.length - 1]!;
    expect(last.toLowerCase()).toContain("call you");
    expect(last.toLowerCase()).not.toContain("booked");
    expect(h.ops).toContain("calendar.failed");
  });
});

describe("Twilio send failure ordering (SECURITY §4)", () => {
  test("P1 escalation is created BEFORE the ack SMS — a Twilio outage cannot lose the emergency", async () => {
    const h = engineHarness({
      sendSms: async () => {
        throw new Error("twilio 500");
      },
    });
    await expect(
      handleInboundSms(h.deps, { body: "I smell gas near my furnace" }),
    ).rejects.toThrow("twilio 500"); // propagates ⇒ Trigger.dev retries the send
    expect(h.escalations.length).toBe(1); // but the escalation already exists
  });
});

describe("weather API down (D5)", () => {
  test("date-band fallback keeps a July dead-AC P1 alive when both APIs are dark", async () => {
    const verdict = await getSeasonalVerdict(
      desertComfort.seasonal,
      new Date("2026-07-06T15:30:00Z"),
      (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    );
    expect(verdict.source).toBe("date-band");
    const det = detectP1("my AC just died completely", verdict);
    expect(det.match).toBe(true);
  });
});
