import { opsPool } from "@hvac/ops-db";
import { parseClientConfig } from "@hvac/shared-config";
import { buildAgentDefinition } from "./agent.js";

/**
 * Agent-as-code (D19): generate/update a client's Retell LLM + agent from
 * their config row. Never dashboard-clone.
 *
 *   pnpm --filter @hvac/voice-agent generate-agent -- --client <clients.id>
 *
 * Stores the created Retell ids back onto the clients row (config.retell) so
 * re-runs update instead of duplicating.
 */
const RETELL = "https://api.retellai.com";

async function retellRequest(path: string, method: string, body: unknown): Promise<any> {
  const key = process.env.RETELL_API_KEY;
  if (!key) throw new Error("RETELL_API_KEY is not set — see MANUAL_SETUP.md A7");
  const res = await fetch(`${RETELL}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Retell ${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function main(): Promise<void> {
  const clientId = process.argv[process.argv.indexOf("--client") + 1];
  if (!clientId) throw new Error("usage: generate-agent -- --client <clients.id>");
  const gatewayBaseUrl = process.env.GATEWAY_BASE_URL;
  if (!gatewayBaseUrl) throw new Error("GATEWAY_BASE_URL is not set — see MANUAL_SETUP.md A14");

  const db = opsPool();
  const res = await db.query(`SELECT id, config FROM clients WHERE id = $1`, [clientId]);
  const row = res.rows[0];
  if (!row) throw new Error(`no clients row ${clientId}`);
  const config = parseClientConfig(row.config);
  const def = buildAgentDefinition(config, { gatewayBaseUrl });

  const existing = (row.config as { retell?: { llm_id?: string; agent_id?: string } }).retell;

  const llm = existing?.llm_id
    ? await retellRequest(`/update-retell-llm/${existing.llm_id}`, "PATCH", def.llm)
    : await retellRequest(`/create-retell-llm`, "POST", def.llm);

  const agentBody = {
    ...def.agent,
    response_engine: { type: "retell-llm", llm_id: llm.llm_id },
  };
  const agent = existing?.agent_id
    ? await retellRequest(`/update-agent/${existing.agent_id}`, "PATCH", agentBody)
    : await retellRequest(`/create-agent`, "POST", agentBody);

  await db.query(
    `UPDATE clients SET config = config || $1::jsonb, updated_at = now() WHERE id = $2`,
    [JSON.stringify({ retell: { llm_id: llm.llm_id, agent_id: agent.agent_id } }), clientId],
  );
  // eslint-disable-next-line no-console
  console.info(`Retell agent ready: agent_id=${agent.agent_id} llm_id=${llm.llm_id}`);
  // eslint-disable-next-line no-console
  console.info(`Next: import the client's number and attach this agent (MANUAL_SETUP C4/C5).`);
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
