import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { P1_TRIGGERS } from "../src/triggers.js";

/**
 * The P1 list is single-sourced from the persona doc §3.1 (ground rule). This test
 * fails if the doc and the code drift — change one, you must change the other.
 */
const personaPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/HVAC-AI-Receptionist-Persona-Template.md",
);

function section31(): string {
  const doc = readFileSync(personaPath, "utf8");
  const start = doc.indexOf("### 3.1");
  const end = doc.indexOf("### 3.2");
  if (start === -1 || end === -1) throw new Error("persona doc §3.1/§3.2 headings not found");
  return doc.slice(start, end).toLowerCase();
}

describe("doc-drift: shared/triage ↔ persona doc §3.1", () => {
  const sec = section31();

  test("every code trigger cites a phrase that still exists in §3.1", () => {
    for (const t of P1_TRIGGERS) {
      expect(sec, `trigger '${t.id}' cites "${t.docPhrase}" — not found in §3.1`).toContain(
        t.docPhrase.toLowerCase(),
      );
    }
  });

  test("every §3.1 bullet concept is covered by a code trigger", () => {
    const requiredConcepts: Array<[string, string]> = [
      ["no heat", "no_heat_extreme_cold"],
      ["no cooling", "no_cool_extreme_heat"],
      ["gas smell", "gas_smell"],
      ["carbon monoxide", "carbon_monoxide"],
      ["electrical burning", "electrical_burning"],
      ["water actively leaking", "water_flooding"],
      ["smoke", "smoke"],
    ];
    const ids = new Set(P1_TRIGGERS.map((t) => t.id));
    for (const [concept, id] of requiredConcepts) {
      expect(sec, `§3.1 concept "${concept}" missing from doc`).toContain(concept);
      expect(ids.has(id), `no code trigger '${id}' for §3.1 concept "${concept}"`).toBe(true);
    }
  });
});
