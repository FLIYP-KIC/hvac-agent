import { describe, expect, test } from "vitest";
import { desertComfort } from "@hvac/shared-config";
import { buildAgentDefinition } from "../agent-config/agent.js";

const GATEWAY = "https://gateway.example.com";

describe("buildAgentDefinition — agent-as-code from a config row (D19)", () => {
  const def = buildAgentDefinition(desertComfort, { gatewayBaseUrl: GATEWAY });

  test("uses a Claude model in the Retell LLM slot", () => {
    expect(def.llm.model.toLowerCase()).toContain("claude");
  });

  test("exposes exactly one custom tool: check_availability against the gateway", () => {
    expect(def.llm.general_tools.length).toBe(1);
    const tool = def.llm.general_tools[0]!;
    expect(tool.name).toBe("check_availability");
    expect(tool.url).toBe(`${GATEWAY}/functions/check-availability`);
  });

  test("begin message greets with company + disclosure (persona §2.3 step 1, D10)", () => {
    expect(def.llm.begin_message).toContain("Desert Comfort HVAC");
    expect(def.llm.begin_message).toContain(desertComfort.disclosureLine);
  });

  test("post-call webhook points at the gateway", () => {
    expect(def.agent.webhook_url).toBe(`${GATEWAY}/webhooks/retell/call-completed`);
  });

  test("post-call analysis schema is the closed typed contract (SECURITY §1.3)", () => {
    const fields = def.llm.post_call_analysis_data.map((f) => f.name);
    expect(fields).toContain("tier");
    expect(fields).toContain("outcome");
    expect(fields).toContain("vulnerable_person");
    expect(fields).not.toContain("free_text_notes");
  });
});
