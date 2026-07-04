import { defineConfig } from "@trigger.dev/sdk/v3";

/**
 * One Trigger.dev project serves both operational systems (ARCHITECTURE.md) —
 * task code stays in each system's own directory; this config is the only
 * place that sees both. Retries default on: webhook-driven tasks are
 * idempotent by CallSid/MessageSid (D14), so retry is always safe.
 */
export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "proj_REPLACE_ME",
  dirs: [
    "./missed-call-textback/tasks",
    "./voice-agent/tasks",
    "./observability/tasks",
  ],
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1_000,
      maxTimeoutInMs: 30_000,
      factor: 2,
      randomize: true,
    },
  },
  maxDuration: 300,
});
