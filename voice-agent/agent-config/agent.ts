import type { ClientConfig } from "@hvac/shared-config";
import { buildSystemPrompt } from "./prompt.js";

/**
 * The full Retell agent definition generated from a client config row (D19).
 * Pushed via the Retell API by generate-agent.ts — never dashboard-cloned.
 * post_call_analysis_data is the CLOSED typed contract the on-call-completed
 * spine validates against (SECURITY §1.3): enums and typed fields only, no
 * free-text action channel.
 */

export interface AnalysisField {
  type: "enum" | "string" | "boolean";
  name: string;
  description: string;
  choices?: string[];
}

export interface AgentDefinition {
  agent: {
    agent_name: string;
    voice_id: string;
    language: string;
    webhook_url: string;
    enable_transfer_call: boolean;
    transfer_number: string;
  };
  llm: {
    model: string;
    general_prompt: string;
    begin_message: string;
    general_tools: Array<{
      type: "custom";
      name: string;
      description: string;
      url: string;
      speak_during_execution: boolean;
      speak_after_execution: boolean;
    }>;
    post_call_analysis_data: AnalysisField[];
  };
}

/** Retell-hosted Claude in the LLM slot (D19) — no custom-LLM websocket server. */
const RETELL_LLM_MODEL = "claude-sonnet-5";
/** Warm/calm/competent default per persona §2.1; per-client override via config later. */
const DEFAULT_VOICE_ID = "11labs-Adrian";

export function buildAgentDefinition(
  cfg: ClientConfig,
  opts: { gatewayBaseUrl: string },
): AgentDefinition {
  return {
    agent: {
      agent_name: `${cfg.companyName} — ${cfg.agentName}`,
      voice_id: DEFAULT_VOICE_ID,
      language: "en-US",
      webhook_url: `${opts.gatewayBaseUrl}/webhooks/retell/call-completed`,
      // Warm transfer to the owner works because the number rides a SIP trunk (D3).
      enable_transfer_call: true,
      transfer_number: cfg.escalationChain[0]!.phone,
    },
    llm: {
      model: RETELL_LLM_MODEL,
      general_prompt: buildSystemPrompt(cfg),
      begin_message: `Thanks for calling ${cfg.companyName}, this is ${cfg.agentName}. ${cfg.disclosureLine} How can I help you today?`,
      general_tools: [
        {
          type: "custom",
          name: "check_availability",
          description:
            "Look up real open appointment windows. Call this before offering any appointment time. Returns up to 3 labeled windows.",
          url: `${opts.gatewayBaseUrl}/functions/check-availability`,
          speak_during_execution: true,
          speak_after_execution: true,
        },
      ],
      post_call_analysis_data: [
        {
          type: "enum",
          name: "tier",
          description: "Final HVAC triage tier for this call.",
          choices: ["P1", "P2", "P3", "P4"],
        },
        {
          type: "enum",
          name: "outcome",
          description: "What the call concluded with.",
          choices: ["booking_requested", "escalated", "routed", "transferred", "unresolved"],
        },
        { type: "string", name: "slot_start", description: "ISO start of the window the caller chose, if any." },
        { type: "string", name: "slot_end", description: "ISO end of the chosen window." },
        { type: "string", name: "tech_calendar_id", description: "Calendar id of the chosen window (from check_availability)." },
        { type: "string", name: "name", description: "Caller full name." },
        { type: "string", name: "address", description: "Service address." },
        { type: "string", name: "symptom", description: "Symptom in the caller's own words." },
        {
          type: "boolean",
          name: "vulnerable_person",
          description: "Whether anyone in the home is in a vulnerable health situation (yes/no only).",
        },
      ],
    },
  };
}
