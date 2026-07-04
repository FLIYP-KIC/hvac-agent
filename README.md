# HVAC Agent — FlipKickLabs AI Receptionist Platform

Private monorepo for the HVAC AI-receptionist product: an AI phone receptionist ("AVA"),
a missed-call text-back safety net, and the lead-scraper that finds prospects to sell it to.
Pilot scope: **Arizona HVAC companies only**, tested first against the fictional
"Desert Comfort HVAC" profile, then templated per real client.

## The Three Systems (strict boundaries — do not blend)

| System | Folder | What it does | Owns |
|---|---|---|---|
| **Lead Scraper** | [`lead-scraper/`](lead-scraper/) | Google Places API → prospect list → Firecrawl enrichment → PageSpeed website grading (upsell tool) | Neon project 1 (**prospects DB**) |
| **Voice Agent (AVA)** | [`voice-agent/`](voice-agent/) | Retell AI receptionist answering a client's calls 24/7, triaging P1–P4, booking or escalating | Retell agents, `on-call-completed`, daily digest |
| **Missed-Call Text-Back** | [`missed-call-textback/`](missed-call-textback/) | Texts back any call the voice agent (or a human) doesn't catch; classifies, books, or escalates by SMS | `on-missed-call`, `on-sms-reply`, `follow-up-nudge` |

Shared surface (the **only** code both operational systems touch):

| Package | Folder | Contents |
|---|---|---|
| Triage | [`shared/triage/`](shared/triage/) | P1 trigger list (single-sourced from the persona doc §3.1), weather-aware seasonal rules, doc-drift test |
| Calendar | [`shared/calendar/`](shared/calendar/) | `getAvailableSlots` / `bookSlot` (race-safe), used as a library by tasks and via HTTP mid-call by Retell |
| Config | [`shared/config/`](shared/config/) | Typed per-client config schema — the `clients` row contract |
| Ops DB | [`ops-db/`](ops-db/) | Neon project 2 (**operations DB**) schema, migrations, and query helpers |

Cross-cutting apps:

| App | Folder | Contents |
|---|---|---|
| Gateway | [`gateway/`](gateway/) | The single webhook ingress: Twilio voice-status + inbound SMS, Retell post-call webhook, Retell mid-call function calls, DR ping. Validates every signature before anything else runs. |

## Boundary rules (enforced, not aspirational)

- `lead-scraper/` imports nothing from anywhere else and only ever sees `NEON_DATABASE_URL_LEADS`.
- `voice-agent/`, `missed-call-textback/`, and `gateway/` import only from `shared/` + `ops-db/` and only ever see `NEON_DATABASE_URL_OPS`.
- The two Neon databases are **separate Neon projects with separate credentials** — the
  "never mix prospects and operations" rule is enforced by construction.
- The P1 emergency trigger list lives in one place (`shared/triage/`), derived from the persona
  doc — a checked-in test fails if they drift.
- Everything client-specific is a `clients` config row. No client names, hours, fees, or phrasing
  in code, ever.

## Documents as memory — where to look

| Doc | Purpose |
|---|---|
| [`BUILD_STATUS.md`](BUILD_STATUS.md) | **Living build state.** Resume from here after any session restart — never re-derive. |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Every ruling the owner made (D1–D21) and why. If code seems opinionated, the reason is here. |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Repo layout, data flow end-to-end, the two-stage telephony lifecycle, env var registry. |
| [`SECURITY.md`](SECURITY.md) | Prompt-injection resistance, webhook auth, SMS-pumping defenses, data retention. Referenced by both operational systems' TASKS docs — not duplicated into them. |
| [`MANUAL_SETUP.md`](MANUAL_SETUP.md) | Every human step (accounts, numbers, A2P, calendar sharing) with lead-time warnings. Code never blocks on these — build against the env var placeholder. |
| [`docs/OBSERVABILITY.md`](docs/OBSERVABILITY.md) | Dead-man's switch, synthetic canary call, failure alerting, usage metering/caps. |
| [`docs/HVAC-AI-Receptionist-Persona-Template.md`](docs/HVAC-AI-Receptionist-Persona-Template.md) | **Canonical** persona + triage spec. §3.1 is the single source of the P1 trigger list. |
| [`voice-agent/TASKS.md`](voice-agent/TASKS.md) | Voice agent build plan (constraints → env vars → checklist → test scripts → DoD). |
| [`missed-call-textback/TASKS.md`](missed-call-textback/TASKS.md) | Text-back build plan + SMS behavior spec (verbatim from source docs). |
| [`lead-scraper/TASKS.md`](lead-scraper/TASKS.md) | Scraper build plan (verbatim from source docs). |
| [`docs/source-specs/`](docs/source-specs/) | Original planning docs (build plan, kickoff prompt) — historical reference, not live specs. |

## Stack

- **TypeScript** (Node 22, pnpm workspaces) for everything operational; **Python 3.12** for the scraper.
- **Trigger.dev v3** — durable task orchestration (one project, task modules per system).
- **Twilio** — numbers, SMS (Messaging Service opt-out handling), elastic SIP trunking to Retell.
- **Retell AI** — voice conversation layer, Retell-hosted Claude in the LLM slot (D19).
- **Anthropic Claude** — SMS classification + digest summaries (typed structured output only).
- **Neon Postgres** ×2 — prospects DB (scraper) and operations DB (everything else).
- **Google Calendar API** — availability + booking via service account (D18).
- **NWS/Open-Meteo weather** — free, keyless live-weather input to seasonal P1 rules (D5).
- **Vitest / pytest** — unit, adversarial-injection, and fallback suites.

## Workflow

Each build section is a GitHub issue; work lands as a PR per section, merged after its tests
pass (unit + that section's slice of the adversarial and fallback suites). `BUILD_STATUS.md`
is updated in the same PR. Env vars are **placeholders** until the owner fills them in —
no fabricated keys, nothing hits a live API until then.
