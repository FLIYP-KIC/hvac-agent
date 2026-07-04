import { describe, expect, test } from "vitest";
import { countSegments, enforceSendable, MessageTooLongError } from "../src/segments.js";
import { desertComfort } from "@hvac/shared-config";

describe("countSegments — GSM-7/UCS-2 aware (TASKS §4.2)", () => {
  test("short GSM text is one segment", () => {
    expect(countSegments("Sorry we missed you! What's going on with your system?")).toBe(1);
  });

  test("160 GSM chars is one segment; 161 is two", () => {
    expect(countSegments("a".repeat(160))).toBe(1);
    expect(countSegments("a".repeat(161))).toBe(2);
  });

  test("GSM extended chars (e.g. ~) cost two septets", () => {
    expect(countSegments("a".repeat(159) + "~")).toBe(2); // 159 + 2 septets = 161
  });

  test("an emoji forces UCS-2: 71 chars becomes two segments", () => {
    expect(countSegments("👍" + "a".repeat(69))).toBe(2);
  });
});

describe("enforceSendable — the hard ceiling is enforced, not aspirational (TASKS §11)", () => {
  test("returns segment count for compliant messages", () => {
    expect(enforceSendable("You're booked for Mon 9-11am.", desertComfort.messaging)).toEqual({
      segments: 1,
    });
  });

  test("throws MessageTooLongError beyond the config hard ceiling (300)", () => {
    expect(() => enforceSendable("x".repeat(301), desertComfort.messaging)).toThrow(
      MessageTooLongError,
    );
  });

  test("throws beyond 2 segments even if under the char ceiling (UCS-2 case)", () => {
    // 200 emoji chars is well under 300 chars but 3 UCS-2 segments.
    expect(() => enforceSendable("👍".repeat(100), desertComfort.messaging)).toThrow(
      MessageTooLongError,
    );
  });
});
