# Architecture

Approved 2026-07-04 (Step 1 of the kickoff review). Rulings behind every choice: [`DECISIONS.md`](DECISIONS.md).

## Repo layout

```
hvac-agent/
├── lead-scraper/                  # System 1 — Python/Docker, Neon project 1 (prospects)
│   ├── worker/                    #   places_client.py, db.py, town_grid_search.py, enrich.py, grade.py
│   ├── sql/init.sql               #   businesses (+ enrichment, website_grades)
│   ├── docker-compose.yml         #   self-hosted Firecrawl stack
│   └── README.md / TASKS.md / .env.example
│
├── voice-agent/                   # System 2 — Retell agent-as-code
│   ├── TASKS.md                   #   build plan (constraints → env → checklist → tests → DoD)
│   ├── agent-config/              #   prompt template + agent generation from client config (Retell API)
│   └── tasks/                     #   Trigger.dev: on-call-completed, daily-digest
│
├── missed-call-textback/          # System 3 — SMS safety net
│   ├── TASKS.md
│   └── tasks/                     #   Trigger.dev: on-missed-call, on-sms-reply, follow-up-nudge
│
├── gateway/                       # Webhook ingress (Hono). Signature validation FIRST, then
│                                  # tasks.trigger(...). Routes: twilio voice-status, twilio sms,
│                                  # retell post-call, retell mid-call function, DR ping, health.
│
├── shared/
│   ├── triage/                    # p1-triggers.json + weather/seasonal rules + doc-drift test
│   ├── calendar/                  # getAvailableSlots / bookSlot (race-safe) + HTTP wrapper
│   └── config/                    # zod client-config schema (the clients row contract)
│
├── ops-db/                        # Neon project 2 (operations): sql migrations + query helpers
│
├── SECURITY.md · MANUAL_SETUP.md · BUILD_STATUS.md
└── docs/                          # DECISIONS, ARCHITECTURE, OBSERVABILITY, persona doc, source specs
```

**Import rules:** `lead-scraper` imports nothing. `voice-agent`, `missed-call-textback`,
`gateway` import only `shared/*` + `ops-db`. Deployment: one Trigger.dev project (task files
from both systems), one gateway process (Node, deploy anywhere), scraper runs via Docker on demand.

## Telephony — two-stage number lifecycle (D3)

**Stage A — text-back only (first thing sold to a client).**
Twilio number on Programmable Voice. TwiML `<Dial>` forwards to the business's existing line
with the Twilio-hosted DR TwiML Bin as action fallback. Dial status callback
(`no-answer` / `busy` / `failed`) → gateway → `on-missed-call`.

**Stage B — voice agent live (same number upgraded).**
Number moves to an elastic SIP trunk; origination URI = `sip.retellai.com`; Retell answers as AVA.
"Missed" now means *Retell didn't take the call*: the trunk's **Disaster Recovery URL** returns the
Twilio-hosted TwiML Bin (forward to owner cell → voicemail — zero dependency on our infra, D13)
and pings the gateway to fire the text-back if our infra is up.
Calls Retell answered but fumbled (hang-up, nothing accomplished) are caught post-call (D7).

## End-to-end call flow (Stage B)

1. Call → Twilio number → SIP trunk → **Retell (AVA)**, Claude in Retell's LLM slot.
   Per-call dynamic variables carry: business-hours state, holiday/pause state, seasonal P1
   weather verdict, fee-disclosure config.
2. Mid-call slot check → Retell custom function → **gateway** (shared-secret auth) →
   `shared/calendar.getAvailableSlots()` → spoken to caller.
3. Call ends → Retell webhook (signature-verified) → **`on-call-completed`**:
   - Re-run the **deterministic P1 check** over the transcript. Regex verdict beats the model, both directions.
   - **P2/P3** → `bookSlot()` (re-verifies at write) → confirmation SMS → Neon.
   - **P1** → escalation chain (tech → owner → backup, per-hop timeout, waitpoint) →
     auto-book or approval per client's booking-authority flag (D8).
   - **P4** → log + route per config. No booking.
   - **Unresolved** → trigger text-back opener (D7).
4. Every call writes `calls` + `usage_events` rows regardless of branch.

## Text-back conversation flow

Opener within seconds of a missed call → caller replies → **deterministic P1 regex first**
(match ⇒ one safety/escalation message + chain fires; never triage P1 by text ping-pong) →
otherwise Claude classifies to a typed schema `{tier, fields, needs_clarification}` →
at most one clarifying question → 2–3 numbered slots → reply-a-digit booking → confirmation.
One nudge max (checks for newer inbound first). STOP/HELP is Twilio Messaging Service built-in.
Owner texts from the configured owner number are intercepted as **commands**
(`PAUSE TODAY` / `RESUME` / `CLOSED <date>` / `STATUS`) before any classification (D17).

## Environment variable registry

| Variable | System | Notes |
|---|---|---|
| `NEON_DATABASE_URL_LEADS` | lead-scraper only | Neon project 1. Never referenced by operational code. |
| `GOOGLE_MAPS_API_KEY` | lead-scraper | Places API (New) only, IP-restricted |
| `PAGESPEED_API_KEY` | lead-scraper (Phase 2) | PageSpeed Insights only |
| `FIRECRAWL_API_URL` | lead-scraper | compose-network URL, not a secret |
| `NEON_DATABASE_URL_OPS` | ops systems | Neon project 2 — the only DB operational code knows |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | gateway, tasks | token also validates inbound webhook signatures |
| `TWILIO_MESSAGING_SERVICE_SID` | text-back | shared toll-free service for pilot; per-client at go-live |
| `RETELL_API_KEY` | voice-agent | agent-as-code generation |
| `RETELL_WEBHOOK_SECRET` | gateway | verify every post-call webhook |
| `CALENDAR_FN_SHARED_SECRET` | gateway | auths Retell's mid-call function calls |
| `ANTHROPIC_API_KEY` | text-back, digest | SMS classification + digest summaries only (voice uses Retell-hosted Claude, D19) |
| `GOOGLE_CALENDAR_CREDENTIALS` | shared/calendar | service-account JSON; clients share calendars to it (D18) |
| `TRIGGER_SECRET_KEY` / `TRIGGER_PROJECT_REF` | tasks | one Trigger.dev project |
| `OPS_ALERT_CONTACT` | observability | SMS target for dead-man's-switch / failures (D12) |
| `GATEWAY_BASE_URL` | gateway | public URL Twilio/Retell webhooks point at |

Weather needs **no key** (NWS / Open-Meteo, D5). Everything per-client lives in the `clients`
config row — never env, never code. All values are placeholders until the owner fills `.env`.
