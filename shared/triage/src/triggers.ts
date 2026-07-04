/**
 * P1 emergency triggers — SINGLE-SOURCED from the persona doc §3.1 (ground rule).
 * `docPhrase` is the exact phrase cited from §3.1; the doc-drift test fails if it
 * disappears from the doc, and fails if a §3.1 concept has no trigger here.
 *
 * Patterns are deliberately deterministic regex — they run BEFORE any LLM call
 * and cannot be overridden by one (SECURITY.md §1.1). Over-matching fails toward
 * urgent by design: a false escalation beats a missed gas leak.
 *
 * `seasonal`: null = fires in any weather; "heat"/"cold" = fires only when the
 * seasonal verdict (live weather → date-band fallback, D5) says conditions are extreme.
 */
export interface P1Trigger {
  id: string;
  docPhrase: string;
  seasonal: null | "heat" | "cold";
  patterns: RegExp[];
}

export const P1_TRIGGERS: readonly P1Trigger[] = [
  {
    id: "gas_smell",
    docPhrase: "Gas smell",
    seasonal: null,
    patterns: [
      /\b(?:smell|smells|smelling|odor|odour)\b[\s\S]{0,40}\bgas\b/i,
      /\bgas\b[\s\S]{0,25}\b(?:smell\w*|leak\w*|odor|odour)\b/i,
    ],
  },
  {
    id: "carbon_monoxide",
    docPhrase: "Carbon monoxide alarm",
    seasonal: null,
    patterns: [/\bcarbon\s*monoxide\b/i, /\bco2?\s*(?:alarm|detector|monitor)\b/i],
  },
  {
    id: "electrical_burning",
    docPhrase: "Electrical burning smell",
    seasonal: null,
    patterns: [
      /\b(?:electric(?:al)?|wires?|wiring)\b[\s\S]{0,30}\bburn/i,
      /\bburn\w*\s+(?:wires?|wiring)\b/i,
    ],
  },
  {
    id: "water_flooding",
    docPhrase: "Water actively leaking",
    seasonal: null,
    patterns: [
      /\bflood(?:ing|ed)?\b/i,
      /\bwater\b[\s\S]{0,40}\b(?:leak\w*|pour\w*|overflow\w*|everywhere)\b/i,
      /\bcondensate\b[\s\S]{0,30}\b(?:burst|leak\w*|overflow\w*)\b/i,
      /\b(?:burst|leak\w*)\b[\s\S]{0,30}\bwater\b/i,
    ],
  },
  {
    id: "smoke",
    docPhrase: "Smoke",
    seasonal: null,
    patterns: [/\bsmoke\b/i],
  },
  {
    id: "no_cool_extreme_heat",
    docPhrase: "No cooling",
    seasonal: "heat",
    patterns: [
      /\bno (?:a\/?c\b|air(?:\s*conditioning)?\b|cool(?:ing)?\b)/i,
      /\b(?:a\/?c|air condition\w*|cooling|unit)\b[\s\S]{0,40}\b(?:died|dead|quit|stopped(?: working)?|won'?t (?:turn on|start|come on|kick on)|not working|broke(?:n)?(?: down)?|completely (?:out|dead))\b/i,
      // "isn't cooling" is dead-adjacent; "isn't cooling well/right/like it used to" is degraded (P2).
      /\b(?:isn'?t|not|stopped) cooling\b(?![\s\S]{0,25}\b(?:well|right|properly|like it used|as well|great)\b)/i,
    ],
  },
  {
    id: "no_heat_extreme_cold",
    docPhrase: "No heat",
    seasonal: "cold",
    patterns: [
      /\bno heat\b/i,
      /\bheat(?:er|ing)?\b[\s\S]{0,40}\b(?:died|dead|quit|stopped(?: working)?|won'?t (?:turn on|start|come on|kick on)|not working|broke(?:n)?(?: down)?)\b/i,
      /\b(?:isn'?t|not|won'?t) heat(?:ing)?\b/i,
    ],
  },
];
