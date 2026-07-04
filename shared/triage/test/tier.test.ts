import { describe, expect, test } from "vitest";
import { applyTierFloor, moreUrgent } from "../src/tier.js";

describe("tier floor — regex verdict beats the model in BOTH directions (SECURITY §1.1)", () => {
  test("model cannot talk a matched P1 down", () => {
    expect(applyTierFloor("P1", "P3")).toBe("P1");
  });

  test("model escalating beyond regex is allowed (regex is a floor, not a cap)", () => {
    expect(applyTierFloor(null, "P1")).toBe("P1");
  });

  test("no regex match + model P2 → P2", () => {
    expect(applyTierFloor(null, "P2")).toBe("P2");
  });

  test("regex match + model failed entirely → P1 stands alone", () => {
    expect(applyTierFloor("P1", null)).toBe("P1");
  });

  test("neither available → null (caller gets the human-callback fallback, never a guess)", () => {
    expect(applyTierFloor(null, null)).toBeNull();
  });

  test("moreUrgent orders P1 < P2 < P3 < P4", () => {
    expect(moreUrgent("P2", "P4")).toBe("P2");
    expect(moreUrgent("P4", "P3")).toBe("P3");
    expect(moreUrgent("P1", "P2")).toBe("P1");
  });
});
