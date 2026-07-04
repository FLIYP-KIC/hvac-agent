/**
 * Canary scorer (OBSERVABILITY layer 3). Steps are injected closures that
 * throw on failure; every step runs and records even after a failure so the
 * canary_runs row shows exactly which links in the chain are broken, not just
 * the first one.
 */
export interface CanaryStep {
  name: string;
  run(): Promise<void>;
}

export interface CanaryResult {
  passed: boolean;
  steps: Array<{ name: string; ok: boolean; detail?: string }>;
}

export async function scoreCanary(steps: CanaryStep[]): Promise<CanaryResult> {
  const results: CanaryResult["steps"] = [];
  for (const step of steps) {
    try {
      await step.run();
      results.push({ name: step.name, ok: true });
    } catch (error) {
      results.push({
        name: step.name,
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { passed: results.every((s) => s.ok), steps: results };
}
