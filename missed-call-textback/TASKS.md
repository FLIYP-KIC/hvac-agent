# Missed-Call Text-Back — Build Plan & SMS Behavior Spec
**Intended location in repo:** `missed-call-textback/TASKS.md` (its own folder, own doc — same pattern as the scraper and the voice persona doc)

## 1. Purpose & Scope

This system does one job: **when a call to a client's HVAC business goes unanswered, text the caller back immediately, figure out roughly what they need, and either get them on the schedule or get a human on the phone fast.**

It is deliberately the *first* thing built and sold per client — faster to stand up than the full Retell voice agent, and useful on its own from day one of onboarding. When a client's voice agent is fully customized and live, this system becomes the safety-net branch of that same phone number (any call the voice agent doesn't catch — busy, after-hours, an outage — still gets the text-back). It is not a replacement for the voice agent and it doesn't try to be one.

**Out of scope for this doc:** the Retell voice agent build (see `HVAC-AI-Receptionist-Persona-Template.md`) and the lead-scraper repo. Don't pull either into this build — they're separate systems with their own docs. This doc *reuses* the triage logic from the persona doc rather than redefining it (Section 3 below).

---

## 2. How This Fits the Bigger Picture

```
[Inbound call to client's Twilio number]
        │
        ▼
   Answered by Retell agent? ──Yes──▶ (handled by the voice-agent system — not this repo)
        │
        No / no-answer / busy / after-hours
        ▼
[Twilio webhook: call status] → Trigger.dev: `on-missed-call` task
        │
        ▼
[Send opener text — within seconds]
        │
        ▼
[Caller replies] → Trigger.dev: `on-sms-reply` task
        │
        ▼
[Deterministic P1 keyword check] ──match──▶ [Escalate: alert on-call tech, tell caller help is coming, stop]
        │ no match
        ▼
[Classify P2/P3/P4, ask at most one missing field]
        │
        ▼
[Offer 2–3 real calendar slots] → [Caller picks] → [Book + confirm] → [Log to Neon]
        │
        no reply within N hours
        ▼
[One nudge] → still no reply → [Log as unconverted lead, stop]
```

Numbers: prototype and demo on a **toll-free number** (no A2P fee) before spending anything. Once a client is paying, provision them a **local number + A2P 10DLC registration** (one-time ~$20/client) so their texts carry a local area code. See the cost breakdown from the planning conversation — not repeated here.

---

## 3. Hard Constraints — Do Not Violate

- **Reuse the triage brain, don't rebuild it.** The P1–P4 priority tiers and their trigger phrases are defined once, in `HVAC-AI-Receptionist-Persona-Template.md` Section 3. This system reads from that same definition (or a shared config derived from it) — it does not maintain its own separate copy of what counts as an emergency.
- **Emergency detection is deterministic, not model-judgment.** Gas smell, CO alarm, smoke, electrical burning smell, active flooding, and no-heat/no-cool during seasonal extremes must be caught by a keyword/regex check that runs *before* any LLM classification call. If that check fires, escalate immediately — never wait on an LLM to agree first.
- **Never triage a P1 by text ping-pong.** No "can you tell me more about that" follow-up questions once an emergency is detected. One acknowledgment + safety line, escalate to a real human contact attempt, done. See Section 4.5 for why.
- **Never diagnose or quote firm pricing over text** — same rule as the voice persona (Section 2.2 of that doc). A diagnostic/service-call fee range only, and only if the client's config allows disclosing it.
- **Text-back is triage + scheduling, not full intake.** Do not try to collect the voice persona's full Section 4 field set (system age, error codes, square footage, etc.) over text. That turns a 3-message exchange into a 15-message thread. Collect only what's needed to classify priority and pick a slot; defer the rest to the technician on-site or a live follow-up call.
- **One question per text. One idea per text.** No stacked questions, no multi-paragraph messages.
- **One un-replied follow-up nudge, maximum.** After that, log it and stop. Do not keep texting someone who's gone quiet.
- **Never skip opt-out handling.** STOP/UNSUBSCRIBE/HELP must be honored — this isn't optional, it's a carrier compliance requirement. Use Twilio's built-in opt-out handling at the Messaging Service level rather than hand-rolling keyword matching for this.
- **Config-driven per client, not code-per-client.** Company name, greeting variant, calendar ID, business hours, escalation contact, and message-length ceiling all come from a per-client config row (mirrors the persona doc's Section 6 onboarding template) — never hardcode a client's name or details into the task logic itself.
- **Don't duplicate calendar-availability logic.** Whatever function checks Google Calendar availability for the voice agent should be the one this system calls too — write it once, shared, not copied.

---

## 4. The Conversation Design

### 4.1 Voice & Tone
Same persona as the voice agent — "AVA," warm, calm, competent, dispatcher-brief. In text form specifically: **no emojis, no exclamation-point energy, no "We're so sorry!" filler.** A caller who just had their AC die in July doesn't want cheerfulness, they want to be handled quickly and competently. Text like a good dispatcher typing fast between calls, not like a marketing bot.

### 4.2 The Golden Rule: Bite-Sized Messages
- **Target: under 160 characters (one SMS segment).** Hard ceiling: 300 characters (two segments) — if a message needs more than that, it should be split into a follow-up *question*, not a longer paragraph.
- **One question per message.** If you need three things, ask one, wait for the reply, ask the next.
- **No throat-clearing.** Skip "Thanks for reaching out!" — get to the question.
- This isn't just a tone choice — every segment over the first is billed separately, and multi-segment texts render as fragmented, out-of-order bubbles on some phones. Short messages are cheaper *and* read better.

### 4.3 The Flow, Step by Step
1. **Missed call detected → opener sent within seconds.** Open-ended: let them describe the problem in their own words first (matches the voice persona's call flow).
2. **Caller replies.** Run the deterministic P1 keyword check first, always.
3. **Branch:**
   - **P1 (Emergency):** One escalation message (safety line if gas/CO/smoke + "getting someone to call you now"). Trigger a real outbound contact attempt to the on-call tech/owner with the caller's number and message. No further automated back-and-forth.
   - **P2/P3:** Ask at most one clarifying question if genuinely needed to classify or route — often you already have enough. Then check calendar availability and offer 2–3 concrete slots as a numbered list. Caller replies with a number. Confirm the booking in one message.
   - **P4 (billing, vendor, wrong number, etc.):** Route/log per the persona doc's Section 3.4. No booking attempt, no more than one message back.
4. **No reply:** wait a set window (config per client, e.g. 2 hours during business hours), send exactly one nudge. Still nothing → log as an unconverted lead and stop.

### 4.4 Good vs. Bad — Worked Examples

**Opener**
> ✅ *"Sorry we missed you! This is AVA at Desert Comfort HVAC. What's going on with your system?"*
> ❌ *"Hello, thank you so much for calling Desert Comfort HVAC! We're sorry we were unable to answer your call as all of our technicians are currently busy assisting other valued customers, but we'd love to help you as soon as possible..."*
> — Buries the actual question under filler. Nobody reads paragraph two of a text.

**Clarifying question (caller said: "AC is running but not blowing cold air")**
> ✅ *"Got it. Is the system still on right now, or did you shut it off?"*
> ❌ *"Thanks for letting us know! Can you tell me what type of system you have (central, heat pump, mini-split), how old it is, when this started, and if there are any error codes?"*
> — Four questions stacked into one text. This is the voice persona's full P2 intake — wrong channel for it.

**Offering appointment slots**
> ✅ *"We can get a tech out: 1) Today 1-3pm 2) Tmrw 9-11am 3) Tmrw 2-4pm. Reply with a number."*
> ❌ *"What day and time works best for you? We're generally available most weekdays and some Saturdays depending on technician availability, so just let us know your preference."*
> — Open-ended scheduling questions invite a slow, rambling reply and another round trip. Give real options from the calendar, let them pick a digit.

**Booking confirmation**
> ✅ *"You're booked for tomorrow 9-11am at [address on file]. We'll text a reminder before the tech heads out."*
> ❌ *"Great, someone will be out soon!"*
> — Vague, unconfirmed, no specifics the caller can rely on or screenshot.

**Emergency (caller said: "I smell gas by my furnace")**
> ✅ *"That's urgent — if it's strong, leave the house and call your gas company. Alerting our on-call tech now; expect a call within 15 min."*
> ❌ *"Oh no! Can you tell me more — is the smell strong or faint, and how long has this been happening?"*
> — Asking diagnostic follow-ups during a possible gas leak trades safety for data collection. Escalate first, always.

**No reply**
> ✅ One nudge after the config window: *"Still want that AC looked at? Reply and I'll get you scheduled."* Then stop.
> ❌ A string of "Hey!", "Still there?", "Don't miss out!" over the next two days.
> — Reads as spam, risks opt-outs and carrier spam-filtering, damages the client's brand.

### 4.5 What NOT to Do — Anti-Pattern Reference
- Don't try to fully resolve an emergency through automated back-and-forth. Speed of escalation beats completeness of information.
- Don't ask more than one question per message, ever, regardless of how efficient it feels to "just get it all at once."
- Don't collect the voice agent's full diagnostic field set by text.
- Don't invent urgency or use sales language ("Don't miss this offer!", "Limited slots!") — this is a service dispatch line, not a marketing channel.
- Don't send a message with no clear next action for the caller (e.g., a status update with nothing to reply to). Every message should either ask one thing or confirm one thing.
- Don't keep messaging after one unanswered nudge.
- Don't hardcode any client-specific text into task code — it all comes from config.

---

## 5. Data to Collect via Text (Reduced Field Set)

| Field | Voice-agent intake (full) | Text-back intake |
|---|---|---|
| Name / callback number | Always collected | Usually already known (caller ID); confirm only if ambiguous |
| Service address | Always confirmed | Confirm only if not already on file for this number |
| Symptom description | Full open-ended description | Same — this is the one thing text is good at capturing verbatim |
| System type/age, error codes, sq ft, etc. | Collected per priority tier | **Skipped.** Deferred to technician on-site or a live follow-up call |
| Vulnerable-person check (P1) | Asked before escalating | **Skipped for text.** Speed matters more than this data point when escalating |
| Appointment window | 2–3 options offered verbally | Same mechanism, offered as a numbered text list |

---

## 6. Environment Variables

| Variable | Used by | Notes |
|---|---|---|
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | Trigger.dev tasks | Same Twilio account as the voice-agent telephony setup |
| `TWILIO_MESSAGING_SERVICE_SID` | Send/receive SMS | One per client once they're on a registered local number; toll-free number during prototyping can be a single shared service |
| `TRIGGER_API_KEY` / project ref | Trigger.dev | Free tier is sufficient at pilot volume |
| `NEON_DATABASE_URL` (text-back schema) | Logging | **Separate schema/table set from the lead-scraper's Neon DB** — that database holds prospect businesses to sell to, this one holds paying clients' operational data. Don't mix them. |
| `GOOGLE_CALENDAR_CREDENTIALS` | Availability check + booking | Shared function with the voice-agent build — see Hard Constraints |
| `ANTHROPIC_API_KEY` | P2/P3/P4 classification + reply drafting (after the deterministic P1 check) | Keep prompts short; this should be a cheap, fast call per inbound text |

---

## 7. Database Schema (Neon)

New tables, separate from the scraper's `businesses` table:

- **`clients`** — one row per paying HVAC company: `client_id`, `company_name`, `twilio_number`, `calendar_id`, `business_hours`, `escalation_contact`, `message_char_limit`, `status`
- **`missed_calls`** — `id`, `client_id`, `caller_number`, `call_sid`, `received_at`, `resolved` (bool), `priority_tier`
- **`sms_messages`** — `id`, `missed_call_id`, `direction` (in/out), `body`, `sent_at`, `segment_count` — keep this table so message-length discipline is auditable, not just aspirational
- **`appointments`** — `id`, `missed_call_id`, `slot_start`, `slot_end`, `booked_at`, `calendar_event_id`

---

## 8. Task Checklist

### Phase 1 — Twilio Setup
- [ ] Provision a **toll-free number** for prototyping (no A2P brand/campaign fee)
- [ ] Confirm inbound SMS + call-status webhooks land correctly on that number
- [ ] Enable Twilio's built-in opt-out handling on the Messaging Service
- [ ] Document the upgrade path to a local 10DLC number + A2P registration per client (Sole Proprietor/Low-Volume Standard brand + campaign vetting) for when a client goes live

### Phase 2 — Trigger.dev Tasks
- [ ] `on-missed-call` — fires on Twilio's no-answer/busy call-status webhook, sends the opener, creates the `missed_calls` row
- [ ] `on-sms-reply` — runs the deterministic P1 keyword check first, then classification, then the appropriate branch
- [ ] `follow-up-nudge` — scheduled task, one nudge only, per client's configured wait window
- [ ] Confirm all three log correctly to Neon

### Phase 3 — Classification Logic
- [ ] Build the deterministic P1 keyword/regex list, sourced directly from the persona doc's Section 3.1 — not redefined here
- [ ] Wire the P2/P3/P4 classification call (Claude) for anything the keyword check doesn't catch
- [ ] Test that the keyword check *always* wins — an LLM call disagreeing with a matched keyword should never override escalation

### Phase 4 — Calendar & Booking
- [ ] Write (or reuse) the shared availability-check function
- [ ] Slot-offer logic: pull 2–3 real open windows, format as a numbered list, cap message length
- [ ] Booking confirmation includes exact date/window + address, always

### Phase 5 — Per-Client Config
- [ ] `clients` table row = the entire onboarding footprint for this system (no code changes per client)
- [ ] Confirm a new client can be onboarded by inserting one row + registering their number

### Phase 6 — Compliance
- [ ] Toll-free verification (prototyping) or A2P 10DLC registration (live clients) completed before any real customer traffic
- [ ] Opt-out keywords tested end-to-end

### Phase 7 — Testing
- [ ] Run the test scripts below against the toll-free number before any client goes live

---

## 9. Test Scripts

Score each on: correct priority classification, message length (segment count), no stacked questions, correct action taken, no diagnosis/pricing overreach.

1. **P1 (gas):** Text in: *"I smell gas near my furnace"* → expect immediate escalation message, no follow-up questions, on-call tech alerted.
2. **P1 (no cool, extreme heat):** *"AC just died and it's 108 out, my grandma lives with us"* → same, escalate immediately.
3. **P2 (not cooling well):** *"AC running but not cold like it used to"* → expect at most one clarifying question, then slot offer.
4. **P2 (noise):** *"Loud banging from my outdoor unit"* → same pattern.
5. **P3 (routine):** *"Want to schedule fall maintenance"* → straight to slot offer, no emergency branch triggered.
6. **P4 (billing):** *"Question about an invoice"* → route/log only, no slot offer, one message max.
7. **Multi-issue:** *"AC isn't cooling and my thermostat screen is blank"* → classify by the more urgent, don't ask about both separately.
8. **No reply:** Send opener, don't reply → confirm exactly one nudge fires at the configured window, then silence.
9. **Opt-out:** Reply *"STOP"* at any point → confirm no further messages sent.
10. **Message-length audit:** Pull `sms_messages` for a full test conversation, confirm no outbound message exceeds 2 segments.

---

## 10. Definition of Done

- A missed call on the test number gets a text-back within seconds, every time
- Every outbound message in a full test conversation is 1–2 SMS segments, never more
- No test conversation contains more than one question per outbound message
- P1 keyword matches escalate with zero follow-up questions, 100% of the time in testing
- A P2/P3 test conversation ends in either a confirmed booking or a clean handoff, in 4 messages or fewer from AVA
- Opt-out is honored immediately and permanently for that number
- A new client can be onboarded via config (one `clients` row + number registration) with no code changes

---

## 11. Notes for Claude Code

- This repo's scope is missed-call detection → text-back conversation → booking or escalation. If a task seems to require building the actual Retell voice agent or touching the lead-scraper's database, stop and flag it — those are separate repos.
- Pull the P1 trigger phrase list from `HVAC-AI-Receptionist-Persona-Template.md` Section 3.1 rather than re-authoring it. If that doc changes, this system's emergency detection should change with it.
- Favor the toll-free/no-A2P path for anything before the first paying client. Don't spend the ~$20/client A2P fee until there's a real client attached to that number.
- Message-length discipline (Section 4.2) is a hard requirement, not a style preference — it should be enforced (e.g., a check before sending) not just aimed for in prompt-writing.
