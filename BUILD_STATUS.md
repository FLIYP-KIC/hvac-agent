# BUILD_STATUS.md — Living Build State

**Resume from this file after any session restart — do not re-derive state.**
Decisions are settled in [`docs/DECISIONS.md`](docs/DECISIONS.md). Env vars are placeholders until the owner fills `.env` (see `MANUAL_SETUP.md`).

## Sections — ALL CODE COMPLETE (2026-07-04)

- [x] **S1 — Foundation** (#1, bootstrap commit): repo, workspace, core docs, persona §7 + scraper .env fixes
- [x] **S2 — ops-db** (#2 → PR #13): operations schema, webhook idempotency ledger, race-safe conversation threading
- [x] **S3 — shared/config** (#3 → PR #14): zod clients-row contract + Desert Comfort fixture
- [x] **S4 — shared/triage** (#4 → PR #15): P1 regex from persona §3.1 + doc-drift test, tier floor, NWS→Open-Meteo→date-band weather (fail-urgent)
- [x] **S5 — shared/calendar** (#5 → PR #16): tz-correct availability, union-of-tech-calendars, race-safe bookSlot, Google SA provider
- [x] **S6 — gateway** (#6 → PR #17): signature-validation-first ingress (Twilio HMAC, Retell HMAC, fn shared secret), DR-ping route, scoped mid-call availability
- [x] **S7 — missed-call-textback** (#7 → PR #18): conversation engine (owner cmds → opt-out → P1 regex → slot pick → typed classify), 3 tasks + escalation-timeout walker, segment gate, SMS-pumping caps
- [x] **S8 — voice-agent** (#8 → PR #19): prompt + agent-as-code via Retell API, on-call-completed spine (P1 floor, booking, owner alert, unresolved→text-back D7)
- [x] **S9 — owner tools** (#9 → PR #20): daily digest (18:00 local, SMS, deterministic counts) + appointment reminders; owner commands landed in S7
- [x] **S10 — observability** (#10 → PR #21): deadmans-switch, synthetic canary (real signed webhooks, scored), usage rollup + caps, retention purge
- [x] **S11 — adversarial + fallback suites** (#11 → PR #22): injection suite + dependency-failure suite; **found and fixed** the calendar-outage gap in the engine
- [x] **S12 — lead-scraper** (#12 → PR #23): Python skeleton per its TASKS.md; Phase 2 grader code shipped but RUN-GATED on Phase 1 verification

**Test state:** 185 vitest tests + 12 pytest tests, all green. `pnpm test` at root; `lead-scraper/worker/.venv/bin/python -m pytest` for the scraper.

## What remains (all owner-side or live-credential-gated)

1. **Fill `.env`** from `.env.example` as `MANUAL_SETUP.md` steps A1–A15 / B1–B3 complete.
2. Run `ops-db/sql/init.sql` + `ops-db/sql/seed-canary.sql` against Neon project 2; `lead-scraper/sql/init.sql` against project 1.
3. Deploy gateway (any Node host) → set `GATEWAY_BASE_URL`; `npx trigger.dev deploy` for tasks (`trigger.config.ts` ready).
4. Point Twilio number webhooks + Retell webhook at the gateway; create the DR TwiML Bin (A6/C3).
5. Live-call test gate: run persona §5.1's ten scripts + text-back §9's ten against the real toll-free number before any client traffic (MANUAL_SETUP D6).
6. Stage B when ready: elastic SIP trunk → Retell (C1–C5) + `generate-agent` per client.

## Notes / decisions made during build (beyond DECISIONS.md)

- Gateway app added (webhook ingress): Trigger.dev v3 tasks fire from our backend, so signature validation lives in one place.
- `shared/escalation`, `shared/twilio` added to the thin shared surface: both systems walk chains / send SMS and may not import each other; text-back re-exports keep its API stable.
- Mid-call the model gets READ-ONLY availability; booking happens post-call from typed analysis data — calendar writes stay out of model reach entirely (SECURITY §1.4).
- Voice booking race (slot gone by call end): caller gets an invite-to-reply SMS and the thread continues in the text-back system — systems compose via the phone number, never via imports.
- Digest is deterministic counts (no LLM): survives full LLM outages and can't leak call content; Claude-written digest prose deferred.
- Canary uses Twilio magic test number `+15005550006` as caller so no real SMS lands; scoring is DB-effect-based.
- `init.sql` was amended in place during S9/S10 (pre-deployment; no live DB exists yet). After first deploy, schema changes become numbered migration files.
- Scraper venv (`.venv`) is local-only for pytest; Docker image installs from requirements.txt.
