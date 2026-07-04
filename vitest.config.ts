import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    // Root-level suites (tests/adversarial, tests/fallback) live outside any
    // workspace package; map the workspace names to their source entry points.
    alias: {
      "@hvac/shared-config": r("./shared/config/src/index.ts"),
      "@hvac/shared-triage": r("./shared/triage/src/index.ts"),
      "@hvac/shared-calendar": r("./shared/calendar/src/index.ts"),
      "@hvac/shared-escalation": r("./shared/escalation/src/index.ts"),
      "@hvac/shared-twilio": r("./shared/twilio/src/index.ts"),
      "@hvac/ops-db": r("./ops-db/src/index.ts"),
      "@hvac/missed-call-textback": r("./missed-call-textback/src/index.ts"),
      "@hvac/observability": r("./observability/src/index.ts"),
    },
  },
  test: {
    include: [
      "shared/**/*.test.ts",
      "ops-db/**/*.test.ts",
      "gateway/**/*.test.ts",
      "voice-agent/**/*.test.ts",
      "missed-call-textback/**/*.test.ts",
      "observability/**/*.test.ts",
      "tests/**/*.test.ts",
    ],
    environment: "node",
    // External APIs are never hit in tests — everything is mocked or fake-clocked.
    // Adversarial and fallback suites live under tests/ and run in CI like unit tests.
  },
});
