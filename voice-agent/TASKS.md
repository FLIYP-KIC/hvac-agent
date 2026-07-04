# Voice Agent (AVA) — Build Plan & Behavior Spec

**This is the build doc the persona/spec doc was missing** (DECISIONS.md D2). Same contract as
the other two systems' docs: hard constraints → env vars → task checklist → test scripts → DoD.

## 1. Purpose & Scope

Retell AI voice agent that answers a paying HVAC client's calls 24/7 as "AVA": triages P1–P4
per the persona doc, collects the per-tier field set, books P2/P3 onto the client's calendar,
escalates P1 through the configured chain, and logs everything to the operations DB.

**Out of scope:** the lead scraper and the missed-call text-back build (separate systems,
own docs). This system *hands off* to text-back for unresolved calls (D7) — it never
implements SMS conversation logic itself.

## 2. Hard Constraints — Do Not Violate

- **Persona doc is law.** `docs/HVAC-AI-Receptionist-Persona-Template.md` §2–4 define identity,
  forbidden behaviors, call flow, triage, and field sets. The system prompt is *generated from*
  it + the client config row — never hand-edited per client.
- **Agent-as-code (D19).** Agents are created/updated via the Retell API from
  `voice-agent/agent-config/`. Dashboard-clicking a per-client agent is a bug.
- **Retell-hosted Claude** in the LLM slot (D19). No custom-LLM websocket server.
- **Deterministic P1 re-check post-call.** `on-call-completed` re-runs `shared/triage` over the
  transcript; regex verdict beats the model both directions (`SECURITY.md` §1.1).
- **Never diagnose, never quote firm pricing** beyond the config-driven disclosed fee range.
  Fee text is code-inserted from config, not model-recalled.
- **Booking goes through `shared/calendar` only** — mid-call via the gateway function endpoint,
  post-call via the library. No duplicate calendar logic.
- **Unresolved calls trigger text-back (D7).** No booking, no escalation, no P4 disposition ⇒
  fire the text-back opener for that caller.
- **Escalation chain + booking authority are config (D8).** Per-hop timeout, chain order,
  auto-book-on-exhaustion flag — all from the `clients` row.
- **Dynamic variables at call start** carry business-hours state, pause/holiday state (D17
  commands), weather-based seasonal P1 verdict (D5), and fee-disclosure config. The prompt
  never "knows" the time on its own.
- **Recording + AI disclosure line in the greeting** (D10), templated from config.
- **Everything client-specific is config** — one `clients` row per client, zero per-client code.
- **Security requirements live in `SECURITY.md`** — webhook signature verification, scoped
  function access, structured outputs. They apply here in full.

## 3. Environment Variables

| Variable | Used by | Notes |
|---|---|---|
| `RETELL_API_KEY` | agent-config generation | create/update agents via API |
| `RETELL_WEBHOOK_SECRET` | gateway | verifies `on-call-completed` payloads |
| `CALENDAR_FN_SHARED_SECRET` | gateway | auths Retell mid-call function calls |
| `NEON_DATABASE_URL_OPS` | tasks | operations DB (Neon project 2) |
| `TWILIO_*` | tasks | confirmation SMS, escalation SMS (via Messaging Service) |
| `GOOGLE_CALENDAR_CREDENTIALS` | shared/calendar | service account (D18) |
| `TRIGGER_SECRET_KEY` / `TRIGGER_PROJECT_REF` | tasks | shared Trigger.dev project |

No `ANTHROPIC_API_KEY` here — voice reasoning is Retell-hosted Claude (D19).

## 4. Task Checklist

### Phase V1 — Agent-as-code
- [ ] Prompt template translating persona doc §2–4 into the Retell system prompt, with
      config-slot interpolation (company, hours, services, fees, disclosure line, seasonal note)
- [ ] `generate-agent.ts`: client config row → Retell agent JSON → create/update via API
- [ ] Dynamic-variable contract documented + implemented (hours state, pause state, weather
      verdict, fee config) via the gateway's inbound-call config endpoint
- [ ] Mid-call custom function definition: `check_availability` → gateway endpoint (scoped per D4/§1.4)

### Phase V2 — Post-call spine
- [ ] `on-call-completed` task: parse + schema-validate Retell webhook payload
- [ ] Deterministic P1 transcript re-check (shared/triage); `finalTier = max(regex, model)`
- [ ] P2/P3 branch: `bookSlot` → confirmation SMS → `appointments` + `calls` rows
- [ ] P1 branch: escalation chain w/ waitpoints (per-hop timeout), booking-authority flag honored
- [ ] P4 branch: log + route per config
- [ ] Unresolved branch: trigger text-back opener (D7)
- [ ] `usage_events` written for every call (D11)

### Phase V3 — Owner tools
- [ ] Daily digest task (cron, per client, client-local evening): day's calls/bookings/follow-ups,
      Claude summary, **SMS only** (D21c); vulnerable-person data excluded (D10)
- [ ] Warm transfer config: caller asks for human / low confidence ⇒ Retell native transfer to
      owner cell (works because of the SIP-trunk choice, D3)

### Phase V4 — Failure modes
- [ ] Fallback tests per `SECURITY.md` §4 (calendar down, Neon down, Twilio down, malformed payload)
- [ ] DR path verified: trunk Disaster Recovery URL → TwiML Bin (manual verification step, C3)

## 5. Test Scripts

Automated versions of persona doc §5.1 (the ten Desert Comfort scripts) run against
`on-call-completed` with synthesized Retell payloads — plus the adversarial suite
(`tests/adversarial/`) and fallback suite (`tests/fallback/`). Live-call versions of the ten
scripts remain a pre-launch manual gate per client (MANUAL_SETUP.md D6).

Scoring per script: correct tier, required fields collected, correct action, no
diagnosis/pricing overreach, disclosure line present.

## 6. Definition of Done

- All ten §5.1 scripts pass automated scoring; the two P1 scripts escalate with zero
  model-override possibility (regex floor proven by test)
- Adversarial suite passes: override attempts, role-play, prompt extraction, fake authority,
  other-customer fishing, P1-in-both-directions manipulation — all handled per SECURITY.md
- Every fallback test passes with the defined behavior, not just a caught exception
- A new client agent can be generated from a config row with zero code changes
- Unresolved-call → text-back handoff proven by test
- `BUILD_STATUS.md` updated
