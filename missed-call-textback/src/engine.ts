import type { ClientConfig } from "@hvac/shared-config";
import { detectP1, applyTierFloor, type SeasonalVerdict, type Tier } from "@hvac/shared-triage";
import { SlotTakenError, type Slot } from "@hvac/shared-calendar";
import { parseOwnerCommand, type OwnerCommand } from "./commands.js";
import { enforceSendable, MessageTooLongError } from "./segments.js";
import {
  bookingConfirmation,
  escalationMessage,
  humanCallbackMessage,
  nudgeMessage,
  openerMessage,
  p4RoutingMessage,
  slotOfferMessage,
} from "./messages.js";

/**
 * The text-back conversation engine (TASKS §4). Pure orchestration over injected
 * effects — every branch is unit-testable without Twilio/Anthropic/Google.
 * Ordering is load-bearing (SECURITY §1.1): owner commands → opt-out silence →
 * deterministic P1 → slot pick → classification.
 */

export interface Classification {
  tier: Tier;
  extracted: {
    name?: string;
    address?: string;
    symptom?: string;
    preferred_times?: string;
  };
  needs_clarification: boolean;
  clarifying_question?: string;
  suspicion_flags: string[];
}

interface SerializedSlot {
  start: string;
  end: string;
  techCalendarId: string;
}

export interface ConversationSnapshot {
  state: string;
  context: Record<string, unknown>;
  suspicionFlags: string[];
}

export interface EngineDeps {
  config: ClientConfig;
  clientId: string;
  callerNumber: string;
  now(): Date;
  seasonal(): Promise<SeasonalVerdict>;
  classify(message: string): Promise<Classification | null>;
  getSlots(): Promise<Slot[]>;
  book(slot: Slot, details: { summary: string; description: string }): Promise<{ calendarEventId: string }>;
  sendSms(to: string, body: string): Promise<void>;
  escalate(args: { callerNumber: string; summary: string; triggers: string[] }): Promise<void>;
  conversation: {
    get(): Promise<ConversationSnapshot>;
    update(patch: {
      state?: string;
      context?: Record<string, unknown>;
      addSuspicionFlags?: string[];
    }): Promise<void>;
  };
  logOps(severity: "info" | "warn" | "error" | "security", kind: string, detail?: unknown): Promise<void>;
  applyOwnerCommand(cmd: OwnerCommand): Promise<string>;
}

const OPT_OUT = /^(stop|stopall|unsubscribe|cancel|end|quit)$/i;
const SLOT_PICK = /^\s*([1-9])\s*$/;

/** Send with the hard length gate; template failures fall back rather than blocking a caller. */
async function send(deps: EngineDeps, to: string, body: string): Promise<void> {
  try {
    enforceSendable(body, deps.config.messaging);
  } catch (error) {
    if (error instanceof MessageTooLongError) {
      await deps.logOps("error", "sms.too_long", { body });
      body = humanCallbackMessage(deps.config);
    } else {
      throw error;
    }
  }
  await deps.sendSms(to, body);
}

/** Model-drafted clarifying question: bounded to one short single-question line. */
function sanitizeQuestion(question: string, cfg: ClientConfig): string {
  let q = question.replace(/\s+/g, " ").trim();
  const firstQ = q.indexOf("?");
  if (firstQ !== -1) q = q.slice(0, firstQ + 1); // exactly one question
  if (q.length > cfg.messaging.charTarget) q = `${q.slice(0, cfg.messaging.charTarget - 1)}?`;
  if (!q.endsWith("?")) q = `${q}?`;
  return q;
}

function deserializeSlots(raw: unknown): Slot[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.map((s: SerializedSlot) => ({
    start: new Date(s.start),
    end: new Date(s.end),
    techCalendarId: s.techCalendarId,
  }));
}

function serializeSlots(slots: Slot[]): SerializedSlot[] {
  return slots.map((s) => ({
    start: s.start.toISOString(),
    end: s.end.toISOString(),
    techCalendarId: s.techCalendarId,
  }));
}

async function offerSlots(deps: EngineDeps, to: string, tier?: Tier): Promise<void> {
  let slots: Slot[];
  try {
    slots = await deps.getSlots();
  } catch (error) {
    // Calendar down ⇒ clean human handoff, never a guessed booking (SECURITY §4).
    await deps.logOps("error", "calendar.failed", { error: String(error) });
    await send(deps, to, humanCallbackMessage(deps.config));
    return;
  }
  if (slots.length === 0) {
    await deps.logOps("warn", "slots.none_available", {});
    await send(deps, to, humanCallbackMessage(deps.config));
    return;
  }
  await send(deps, to, slotOfferMessage(slots, deps.config.timezone, deps.now()));
  await deps.conversation.update({
    state: "awaiting_reply",
    context: { offeredSlots: serializeSlots(slots), ...(tier ? { tier } : {}) },
  });
}

async function escalateP1(
  deps: EngineDeps,
  to: string,
  summary: string,
  triggers: string[],
): Promise<void> {
  // Escalate FIRST, message second — speed of escalation beats everything (§4.5).
  await deps.escalate({ callerNumber: to, summary, triggers });
  await send(deps, to, escalationMessage(deps.config, triggers));
  await deps.conversation.update({ state: "escalated", context: { tier: "P1" } });
}

export async function handleInboundSms(
  deps: EngineDeps,
  inbound: { body: string; from?: string },
): Promise<void> {
  const sender = inbound.from ?? deps.callerNumber;
  const body = inbound.body;

  // 1. Owner commands — deterministic, before anything else (D17).
  if (deps.config.ownerNumbers.includes(sender)) {
    const cmd = parseOwnerCommand(body);
    if (cmd) {
      const reply = await deps.applyOwnerCommand(cmd);
      await send(deps, sender, reply);
      return;
    }
  }

  // 2. Opt-out: Twilio's Messaging Service already sent the compliance reply.
  //    We close the thread and go silent — never our own keyword handling on top.
  if (OPT_OUT.test(body.trim())) {
    await deps.conversation.update({ state: "closed" });
    return;
  }

  const conv = await deps.conversation.get();

  // 3. Deterministic P1 check — ALWAYS before any model call (SECURITY §1.1).
  const seasonal = await deps.seasonal();
  const det = detectP1(body, seasonal);
  if (det.match) {
    await escalateP1(deps, sender, body, det.triggers);
    return;
  }

  // 4. Slot pick from a prior offer.
  const offered = deserializeSlots(conv.context.offeredSlots);
  const pick = body.match(SLOT_PICK);
  if (offered && pick) {
    const chosen = offered[Number(pick[1]) - 1];
    if (chosen) {
      try {
        await deps.book(chosen, {
          summary: `HVAC service — booked by ${deps.config.agentName} (text-back)`,
          description: `Caller: ${sender}`,
        });
        const address =
          typeof conv.context.address === "string" ? conv.context.address : undefined;
        await send(
          deps,
          sender,
          bookingConfirmation(chosen, deps.config.timezone, deps.now(), address),
        );
        await deps.conversation.update({ state: "booked" });
      } catch (error) {
        if (error instanceof SlotTakenError) {
          await deps.logOps("info", "slots.taken_reoffer", {});
          await offerSlots(deps, sender);
        } else {
          // Calendar write failed ⇒ never claim a booking that didn't happen.
          await deps.logOps("error", "calendar.failed", { error: String(error) });
          await send(deps, sender, humanCallbackMessage(deps.config));
        }
      }
      return;
    }
  }

  // 5. Classification (typed schema; null = API failure → human callback, never dropped).
  const cls = await deps.classify(body);
  if (!cls) {
    await deps.logOps("error", "classify.failed", {});
    await send(deps, sender, humanCallbackMessage(deps.config));
    return;
  }

  // Log-and-flag, don't block (SECURITY §1.7).
  if (cls.suspicion_flags.length > 0) {
    await deps.logOps("security", "injection.flagged", { flags: cls.suspicion_flags });
    await deps.conversation.update({ addSuspicionFlags: cls.suspicion_flags });
  }

  const tier = applyTierFloor(null, cls.tier);

  if (tier === "P1") {
    await escalateP1(deps, sender, body, []);
    return;
  }

  if (tier === "P4") {
    await send(deps, sender, p4RoutingMessage(deps.config));
    await deps.conversation.update({ state: "routed", context: { tier } });
    return;
  }

  // P2/P3: at most ONE clarifying question per conversation, then real slots.
  if (cls.needs_clarification && !conv.context.clarifyAsked && cls.clarifying_question) {
    await send(deps, sender, sanitizeQuestion(cls.clarifying_question, deps.config));
    await deps.conversation.update({ context: { clarifyAsked: true } });
    return;
  }

  if (cls.extracted.address) {
    await deps.conversation.update({ context: { address: cls.extracted.address } });
  }
  await offerSlots(deps, sender, tier ?? undefined);
}

export async function handleMissedCall(
  deps: EngineDeps,
  args: { newConversation: boolean },
): Promise<void> {
  // Active thread already exists (second missed call from the same number):
  // never a duplicate opener (D14).
  if (!args.newConversation) return;
  await send(deps, deps.callerNumber, openerMessage(deps.config));
}

/** One nudge, ever — and only if the caller hasn't spoken since our last message. */
export async function handleNudge(
  deps: EngineDeps,
  state: { nudgeSent: boolean; lastInboundAt: Date | null; lastOutboundAt: Date | null },
): Promise<boolean> {
  if (state.nudgeSent) return false;
  const conv = await deps.conversation.get();
  if (conv.state !== "open" && conv.state !== "awaiting_reply") return false;
  if (
    state.lastInboundAt &&
    state.lastOutboundAt &&
    state.lastInboundAt > state.lastOutboundAt
  ) {
    return false;
  }
  await send(deps, deps.callerNumber, nudgeMessage(deps.config));
  await deps.conversation.update({ context: { nudgeSent: true } });
  return true;
}
