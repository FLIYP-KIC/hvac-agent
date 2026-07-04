import { describe, expect, test } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import { countSegments } from "../src/segments.js";
import {
  openerMessage,
  escalationMessage,
  slotOfferMessage,
  bookingConfirmation,
  nudgeMessage,
  humanCallbackMessage,
  p4RoutingMessage,
  smsSlotLabel,
} from "../src/messages.js";

const TZ = "America/Phoenix";
const NOW = new Date("2026-07-06T15:30:00Z"); // Monday 08:30 Phoenix

const slot = (startZ: string, endZ: string) => ({
  start: new Date(startZ),
  end: new Date(endZ),
  techCalendarId: "cal-1",
});

describe("message templates — config-driven, dispatcher-brief (TASKS §4)", () => {
  test("opener includes agent + company from config and asks the one open question", () => {
    const msg = openerMessage(desertComfort);
    expect(msg).toContain("AVA");
    expect(msg).toContain("Desert Comfort HVAC");
    expect(msg).toMatch(/\?/);
    expect(countSegments(msg)).toBe(1);
  });

  test("no template ever exceeds one segment for typical content", () => {
    const samples = [
      openerMessage(desertComfort),
      escalationMessage(desertComfort, ["gas_smell"]),
      nudgeMessage(desertComfort),
      humanCallbackMessage(desertComfort),
      p4RoutingMessage(desertComfort),
    ];
    for (const m of samples) expect(countSegments(m), m).toBeLessThanOrEqual(1);
  });

  test("gas/CO/smoke escalation leads with the safety line (TASKS §4.4)", () => {
    const msg = escalationMessage(desertComfort, ["gas_smell"]);
    expect(msg.toLowerCase()).toContain("leave the house");
    expect(msg).not.toMatch(/\?/); // never a follow-up question on P1
  });

  test("non-gas P1 escalation has no gas safety line but still no questions", () => {
    const msg = escalationMessage(desertComfort, ["no_cool_extreme_heat"]);
    expect(msg.toLowerCase()).not.toContain("leave the house");
    expect(msg).not.toMatch(/\?/);
  });

  test("slot offer is a numbered list ending in a pick instruction", () => {
    const msg = slotOfferMessage(
      [
        slot("2026-07-06T20:00:00Z", "2026-07-06T22:00:00Z"), // today 1-3pm
        slot("2026-07-07T16:00:00Z", "2026-07-07T18:00:00Z"), // tmrw 9-11am
      ],
      TZ,
      NOW,
    );
    expect(msg).toContain("1)");
    expect(msg).toContain("2)");
    expect(msg.toLowerCase()).toContain("reply");
    expect(countSegments(msg)).toBeLessThanOrEqual(2);
  });

  test("smsSlotLabel: Today/Tmrw/weekday with compact am-pm ranges", () => {
    expect(smsSlotLabel(slot("2026-07-06T20:00:00Z", "2026-07-06T22:00:00Z"), TZ, NOW)).toBe(
      "Today 1-3pm",
    );
    expect(smsSlotLabel(slot("2026-07-07T16:00:00Z", "2026-07-07T18:00:00Z"), TZ, NOW)).toBe(
      "Tmrw 9-11am",
    );
    expect(smsSlotLabel(slot("2026-07-09T14:00:00Z", "2026-07-09T15:00:00Z"), TZ, NOW)).toBe(
      "Thu 7-8am",
    );
  });

  test("booking confirmation has exact window + address line (screenshot-able, §4.4)", () => {
    const msg = bookingConfirmation(
      slot("2026-07-07T16:00:00Z", "2026-07-07T18:00:00Z"),
      TZ,
      NOW,
      "480 E Main St",
    );
    expect(msg).toContain("Tmrw 9-11am");
    expect(msg).toContain("480 E Main St");
    expect(countSegments(msg)).toBeLessThanOrEqual(2);
  });

  test("nudge asks exactly one re-engagement question", () => {
    const msg = nudgeMessage(desertComfort);
    expect(msg.match(/\?/g)?.length).toBe(1);
  });
});
