# Decisions Log

Rulings made by the owner (Brent / FLIYP) on 2026-07-04 against the Step 0 findings list,
plus standing decisions carried from the source docs. **These are settled — don't re-litigate
them in future sessions.** New decisions get appended with a date.

| # | Decision | Ruling |
|---|---|---|
| D1 | Airtable vs Neon | **Neon everywhere.** Persona doc §7 fixed. Non-technical visibility comes from D17 (owner SMS commands) + NocoDB read-only view, not a second system of record. |
| D2 | Voice agent build doc | `voice-agent/TASKS.md` written in the same format as the other two systems' docs. |
| D3 | Telephony | **Twilio-owned number + elastic SIP trunk to Retell (BYOC).** Two-stage lifecycle: Stage A (text-back only, Programmable Voice `<Dial>` forward + status callback) → Stage B (voice agent live, SIP trunk + Disaster Recovery URL). Retell-purchased numbers and `<Dial><Sip>` rejected (SMS split / no transfer). |
| D4 | Shared calendar function | Lives in `shared/calendar/`. Exposed **both** as a library (Trigger.dev tasks) and as an authenticated HTTP endpoint (Retell mid-call function calls). Never duplicated. |
| D5 | Seasonal P1 rule | **Live weather API — free/keyless (NWS `api.weather.gov`, Open-Meteo fallback).** Thresholds config-driven (default: ≥95°F ⇒ no-cool is P1; ≤45°F ⇒ no-heat is P1). If weather lookup fails, fall back to per-client date bands (Phoenix default May–Sept / Nov–Feb) and **fail toward the more urgent tier**. |
| D6 | Existing-customer branch | Attribute, not a fifth tier — looked up against our own Neon call history by caller number. No external CRM in the pilot. This build is the **ideal test template**, tailored per client at onboarding. |
| D7 | Unresolved answered calls | `on-call-completed` inspects outcome; calls that ended with no booking/escalation/P4-disposition trigger the text-back opener. Clients always get a text back. |
| D8 | Escalation + booking authority | **Build both.** Config-driven escalation chain (`on-call tech → owner → backup`, per-hop timeout, default 5 min) AND per-client booking-authority flag (auto-book P1 on chain exhaustion vs. approval-required). Caller-facing "call you back within X min" derives from the chain total. |
| D9 | Webhook security | Mandatory signature validation on every webhook (Twilio request validation, Retell signature). Twilio geo-permissions US/CA only. Per-number and per-client outbound SMS rate caps. In `SECURITY.md`. |
| D10 | Data retention / privacy | Vulnerable-person status stored as **boolean only** (never free text), excluded from digests. Retention: recordings 30d, transcripts + SMS bodies 90d, appointment/booking facts 24mo. Scheduled purge task. Retell recording retention configured to match. Greeting includes recording + AI disclosure line. |
| D11 | Cost metering / caps | `usage_events` table (voice minutes, SMS segments, LLM calls) + daily rollup to owner-of-the-business (us). Per-client soft cap (alert) + hard cap (degrade: agent still answers and escalates P1s; LLM-drafted SMS conversation stops). |
| D12 | Observability | **All three layers**: (1) dead-man's-switch scheduled check (zero events during business hours for an active client ⇒ alert), (2) Trigger.dev run-failure + Twilio Debugger alerts, (3) daily **synthetic canary** exercising the full chain end-to-end, scored automatically. Alert channel: **SMS** to `OPS_ALERT_CONTACT`. |
| D13 | Total-system-down fallback | Twilio-native **TwiML Bin** (forward to owner cell → voicemail) wired as the trunk Disaster Recovery URL and Stage A dial-failure path. Zero dependency on our infra. Hard constraint in both TASKS docs. |
| D14 | Concurrency / idempotency | Dedupe by `CallSid`/`MessageSid` (idempotency keys on tasks). `bookSlot` re-verifies at write time. Nudge task checks for newer inbound before sending. One active conversation per `(client_id, caller_number)`. |
| D15 | Timezone / holidays | **Arizona-only pilot**: default `America/Phoenix` (no DST). `timezone` column still exists per client (IANA); all storage UTC; business-hours evaluated client-local. Holiday/closure list per client via onboarding + owner `CLOSED <date>` SMS command. |
| D16 | Calendar & tech assignment | Pilot wires to **our own Google Calendar** for the test template. Availability = union of per-tech calendars, assignment = first-available. Real clients: capture how they actually book (CRM etc.) in onboarding — future integration, out of pilot scope. |
| D17 | Owner ops surface | **Owner SMS commands** on the client number: `PAUSE TODAY`, `RESUME`, `CLOSED <date>`, `STATUS`. Deterministic parsing (regex), owner recognized by configured phone number. No dashboard in pilot; NocoDB read-only as interim browse tool. |
| D18 | Google Calendar auth | Service account; each client shares their calendar with the SA address. Documented as a `MANUAL_SETUP.md` onboarding step. ServiceTitan/Housecall Pro/Jobber marked out of MVP scope in the customization template. |
| D19 | Retell integration | **Retell-hosted Claude** in the LLM slot (no custom-LLM websocket server; voice path needs no Anthropic key of ours). Agents are **generated via the Retell API from the client config row** (agent-as-code, versioned in `voice-agent/`) — never dashboard-cloned. Per-call context via Retell dynamic variables. |
| D20 | Compliance lead times | Toll-free verification (prototype) and per-client A2P 10DLC are day-1 `MANUAL_SETUP.md` items with lead-time warnings. No real traffic before verification. |
| D21 | Housekeeping | (a) scraper `.env.example` isolation comment fixed. (b) **Two separate Neon projects** (prospects vs operations). (c) **SMS-only** for all pilot communications — no email digests, no email provider. (d) No `leads` table in the ops schema; call records serve that role. |

## Standing ground rules (from source docs — carried forward verbatim)

- Places API only; never scrape Google Maps. Firecrawl only against a business's own site.
- Dedup by `place_id`. Respect the 60-result cap + ZIP subdivision follow-up.
- Never commit secrets; `.gitignore` covers `.env` in every subsystem folder.
- P1 list single-sourced from persona doc §3.1; deterministic check always beats the model.
- One shared calendar-availability function.
- Neither channel diagnoses or quotes firm pricing beyond a disclosed service-fee range.
- Text-back: one question/message, ≤160 char target / 300 hard ceiling (≤2 segments), one nudge max, opt-out via Twilio Messaging Service built-in.
- Config-driven per client; three systems stay separate with a thin shared surface.
