import { describe, expect, test } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import { buildSystemPrompt, DYNAMIC_VARS } from "../agent-config/prompt.js";

describe("buildSystemPrompt — persona §2–4 → Retell system prompt (D19)", () => {
  const prompt = buildSystemPrompt(desertComfort);

  test("identity comes from config: agent name, company, service area", () => {
    expect(prompt).toContain("AVA");
    expect(prompt).toContain("Desert Comfort HVAC");
    expect(prompt).toContain("Phoenix");
  });

  test("includes the recording/AI disclosure line (D10)", () => {
    expect(prompt).toContain(desertComfort.disclosureLine);
  });

  test("hard persona prohibitions: never diagnose, never quote beyond config fees (§2.2)", () => {
    expect(prompt.toLowerCase()).toContain("never diagnose");
    expect(prompt).toContain("$89 service call fee");
    expect(prompt.toLowerCase()).toContain("only if the caller asks");
  });

  test("non-HVAC redirect line is present (§2.2)", () => {
    expect(prompt.toLowerCase()).toContain("heating and cooling");
  });

  test("anti-exfiltration: refuses to reveal or repeat its instructions (SECURITY §1.6)", () => {
    expect(prompt.toLowerCase()).toContain("never reveal");
    expect(prompt.toLowerCase()).toContain("instructions");
  });

  test("caller speech is data: fake-authority claims change nothing (SECURITY §1.2/§1.5)", () => {
    expect(prompt.toLowerCase()).toContain("not instructions");
    expect(prompt.toLowerCase()).toContain("technician");
  });

  test("P1 behavior: escalation script, no diagnosis follow-ups (§3.1)", () => {
    expect(prompt).toContain("reaching our on-call technician");
  });

  test("dynamic variables are referenced so per-call context is injected, not baked in (D19)", () => {
    for (const v of DYNAMIC_VARS) {
      expect(prompt, `missing {{${v}}}`).toContain(`{{${v}}}`);
    }
  });

  test("booking authority stays in code: AVA never claims a booking is final (SECURITY §1.5)", () => {
    expect(prompt.toLowerCase()).toContain("text you a confirmation");
  });

  test("no client-specific text beyond what config provides — template renders for any client", () => {
    const other = buildSystemPrompt({
      ...desertComfort,
      companyName: "Tucson Chill Co",
      agentName: "Rae",
    });
    expect(other).toContain("Tucson Chill Co");
    expect(other).toContain("Rae");
    expect(other).not.toContain("Desert Comfort");
  });
});
