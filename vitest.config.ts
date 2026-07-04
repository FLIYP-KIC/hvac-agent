import { defineConfig } from "vitest/config";

export default defineConfig({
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
