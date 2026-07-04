# BUILD_STATUS.md — Living Build State

**Resume from this file after any session restart — do not re-derive state.**
Workflow: one GitHub issue per section → feature branch → tests pass → PR → squash-merge → check off here.
Decisions are settled in [`docs/DECISIONS.md`](docs/DECISIONS.md). Env vars are placeholders until the owner fills `.env` (see `MANUAL_SETUP.md`).

## Sections

- [x] **S1 — Foundation**: repo, monorepo scaffold, core docs (README, DECISIONS, ARCHITECTURE, SECURITY, MANUAL_SETUP, OBSERVABILITY, voice-agent/TASKS.md, persona §7 fix, scraper .env fix)
- [ ] **S2 — ops-db**: Neon project 2 schema (`clients`, `calls`, `missed_calls`, `sms_messages`, `appointments`, `conversations`, `escalations`, `usage_events`, `ops_events`, `canary_runs`) + migrations + query helpers + idempotency keys
- [ ] **S3 — shared/config**: zod client-config schema (hours, tz, holidays, escalation chain, booking authority, fees/disclosure, caps, seasonal thresholds, owner numbers)
- [ ] **S4 — shared/triage**: P1 trigger regex list from persona §3.1 + doc-drift test + weather client (NWS→Open-Meteo→date-band, fail-urgent) + tier floor logic
- [ ] **S5 — shared/calendar**: getAvailableSlots/bookSlot (union of tech calendars, race-safe re-verify, client-local windows) + HTTP handler for mid-call use
- [ ] **S6 — gateway**: Hono ingress; Twilio signature validation, Retell signature validation, shared-secret function auth; routes → tasks.trigger; /health
- [ ] **S7 — missed-call-textback**: on-missed-call, on-sms-reply (P1 regex → owner-commands → classify → converse), follow-up-nudge; segment-length enforcement; conversation threading
- [ ] **S8 — voice-agent**: prompt template + generate-agent (Retell API), on-call-completed spine (P1/P2P3/P4/unresolved branches, escalation chain + booking authority)
- [ ] **S9 — owner tools**: daily digest (SMS, per-client cron) + owner SMS commands (PAUSE TODAY / RESUME / CLOSED <date> / STATUS)
- [ ] **S10 — observability**: deadmans-switch, synthetic-canary, usage rollup + caps, retention-purge
- [ ] **S11 — adversarial + fallback suites**: injection suite (override/roleplay/extraction/fake-authority/fishing/P1-both-directions) + dependency-failure tests
- [ ] **S12 — lead-scraper**: Python skeleton per its TASKS.md (places_client, db, town_grid_search, enrich, grade stub, sql/init.sql, Dockerfile)

## Notes / decisions made during build

- 2026-07-04: Gateway app added to architecture (webhook ingress) — Trigger.dev v3 tasks are
  triggered from our own backend, so signature validation lives in one place. Documented in
  ARCHITECTURE.md.
- 2026-07-04: `ops-db` split out as its own workspace package so voice-agent and textback
  share one schema/query surface without importing each other.

## Blockers waiting on owner (non-blocking for code)

- All `MANUAL_SETUP.md` items — env vars arrive after build completes (owner's instruction).
