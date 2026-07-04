# Observability, Cost Controls & the Canary (D11, D12)

Nobody notices a silent failure unless something is designed to notice it. Three layers,
all alerting via **SMS** to `OPS_ALERT_CONTACT` (SMS-only pilot, D21c).

## Layer 1 — Dead-man's switch (catches silent death)

Scheduled task `deadmans-switch` (every 30 min):
- For each `clients` row with `status = 'active'`, check whether **any** event
  (call, missed call, SMS, webhook receipt) was logged during the trailing window
  *while inside that client's business hours* (client-local time, D15).
- Zero events across N consecutive business-hour windows (default 2) ⇒ SMS alert
  ("no events for {client} since {t} — Twilio/Retell/gateway may be dark").
- Also verifies the gateway `/health` endpoint responds; failure ⇒ immediate alert.
- The switch itself writes a heartbeat row — if *it* stops running (Trigger.dev dark),
  Trigger.dev's own run-failure notifications are the backstop (Layer 2).

## Layer 2 — Loud-failure alerting (catches visible death)

- **Trigger.dev** run-failure notifications enabled on every production task.
- **Twilio Debugger** webhook pointed at the gateway → `ops_events` + SMS alert on
  error-rate spikes (undelivered SMS, webhook 4xx/5xx from our side).
- Gateway logs every rejected (bad-signature) webhook to `ops_events` (SECURITY.md §2) —
  repeated rejections trigger an alert (someone probing, or a misconfigured vendor webhook).

## Layer 3 — Synthetic canary (watches the full chain — the "backtest")

Daily scheduled task `synthetic-canary` against the **canary client** (a dedicated `clients`
row + test number, never a real client):
1. Simulates a missed call (signed webhook POST to the gateway, exactly as Twilio would send).
2. Waits for the opener SMS record to appear in `sms_messages`.
3. Replies (simulated inbound) with a P3 text → expects classification → slot offer sourced
   from the canary calendar → picks slot 1 → expects a booking row + calendar event +
   confirmation message ≤2 segments.
4. Replies with a P1 phrase on a second thread → expects instant escalation record, zero
   follow-up questions.
5. Scores every step, writes a `canary_runs` row, SMS-alerts on any failed step with the
   step name.

This exercises: gateway signature path → Trigger.dev → triage regex → classifier plumbing →
shared calendar → Neon → SMS pipeline. When Retell is live (Stage B), a monthly *live* canary
call to the test number covers the voice leg (manual or scheduled via Retell outbound).

## Cost metering & caps (D11)

- Every billable action writes a `usage_events` row: `client_id`, `kind`
  (`voice_minutes` | `sms_segment` | `llm_call`), `quantity`, `occurred_at`.
- Daily rollup task aggregates per client into the owner digest **for us** (not the client's
  digest) with estimated $ using configured unit costs.
- Per-client caps in config: `soft_daily_llm_calls`, `hard_daily_llm_calls`,
  `soft_daily_sms_segments`, `hard_daily_sms_segments`.
  - **Soft cap hit** ⇒ SMS alert, everything keeps working.
  - **Hard cap hit** ⇒ degrade, never go dark: P1 regex + escalation still run (deterministic,
    no LLM), booking confirmations still send; LLM-drafted conversational replies stop and
    callers get the human-callback line. Alert fires.
- Retell concurrency is account-wide (20 on free tier) — the canary + usage rollup make
  per-client volume visible so one client can't starve the rest unnoticed.

## Retention purge (D10)

Daily `retention-purge` task: recordings 30d (Retell config), transcripts + SMS bodies 90d,
usage/ops events 13mo, appointments 24mo. Purge runs log a summary row — an audit trail that
deletion actually happens.
