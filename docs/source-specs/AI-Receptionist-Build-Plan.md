# FlipKickLabs — AI Receptionist Build Plan
**Product:** Missed Call Text-Back + AI Receptionist for HVAC Companies (Phoenix/Tucson)
**Owner:** FLIYP / FlipKickLabs.com
**Purpose:** Master build reference — full stack, every workflow node, in build order. Feed this to Fable 5 section by section to implement.

---

## 1. What We're Building (Plain English)

A phone number that:
1. Answers every call for an HVAC contractor, 24/7, in a natural voice.
2. Understands what the caller needs (emergency repair, estimate, existing customer, billing question) using HVAC-specific triage logic.
3. Books an appointment straight onto the contractor's calendar OR texts the owner/on-call tech for urgent jobs.
4. Texts back anyone who calls and hangs up before it's answered (missed-call text-back), even outside this flow.
5. Logs everything to a database so nothing gets lost.
6. Sends the owner a daily digest of calls/bookings.

This is the flagship offer, scoped to HVAC only (see the Persona & Template doc for triage logic and test profile). Everything else (lead follow-up, reviews, invoicing) plugs into the same backbone later, and may extend to other home-service trades down the road — but Phase 1 is HVAC-only, full stop.

---

## 2. Full Stack — Every Layer

| Layer | Tool | Why |
|---|---|---|
| **Telephony (number + SMS)** | Twilio (Voice + SMS) | One vendor for both the phone number and missed-call text-back SMS. Local Phoenix (602) / Tucson (520) numbers available. Connects to Retell via BYOC/SIP so we're never locked into one voice AI vendor. |
| **Voice AI orchestration + voice** | Retell AI, connected via Twilio BYOC (SIP trunking, no extra charge) | Retell handles the phone conversation itself — turn-taking, low latency (~600ms), and call flow logic. **No separate ElevenLabs integration needed:** Retell's voice library includes 1,000+ voices across 29+ languages, and ElevenLabs voices are selectable directly inside Retell. This avoids the latency and complexity of stitching two separate voice vendors together. |
| **LLM (the "brain")** | Claude (via Retell's LLM slot, or direct API call from a Trigger.dev task) | Reasoning quality for HVAC-specific intent classification, filling out job details, deciding "book it" vs "escalate to owner." |
| **Workflow orchestration** | Trigger.dev | TypeScript-native, durable tasks, waitpoints for human-in-the-loop (owner approval on emergency dispatch), self-hostable later if infra ownership matters. |
| **Database / system of record** | **Neon (Postgres)** | Real multi-tenant Postgres: one schema, `client_id` on every table, unlimited clients without per-seat cost or per-base record caps. Free tier autoscales to zero between calls, so idle cost is ~$0. Chosen over Airtable specifically because Airtable's free tier caps at 1,000 records/base and 5 editors, and **every plan** — even paid — is capped at 5 requests/second per base, which is a real risk for an API-first product hit by Trigger.dev on every call. Airtable's model also bills per-editor, which scales badly once you're duplicating a base per client. |
| **Calendar** | Google Calendar API | Every HVAC contractor already has one; avoids building a scheduling UI from scratch. |
| **Hosting for Trigger.dev tasks** | Trigger.dev Cloud (start) | No infra to manage while proving the model; self-host later if margins demand it. |
| **Client dashboard (optional, phase 2+)** | Simple Next.js app on Vercel, reading from Neon | Not needed for MVP — a Postgres GUI (TablePlus, Beekeeper Studio) or a Postgres-backed grid tool (Baserow/NocoDB) is enough for early clients if a visual view is wanted. |
| **Owner notifications** | Twilio SMS + optional Slack webhook | Owner gets a text for every booked job + emergency escalations. |

**Cost per client, rough (500 min/month, small HVAC operation):**
- Retell (all-in: voice infra + TTS + LLM + telephony): realistically **$0.13–$0.31/min**, not the $0.07/min headline rate — budget ~$0.15–0.20/min blended. At 500 min/mo: **$75–100/mo**.
- Twilio number + SMS: $1–2/mo + fractions of a cent per SMS.
- Trigger.dev: free tier easily covers this (10k runs/mo).
- Neon: free tier covers early clients; scales with usage, not seats.
- **Total infra cost: ~$85–115/mo per client.** Sell at $299–499/mo → strong margin, and price with the real per-minute cost in mind, not the headline rate.

**📌 FLAG — Reseller/white-label layer (Phase 5+, not now):**
Once onboarding real clients, **VoiceAIWrapper** is a white-label layer that sits on top of a Retell account via API key — lets you mark up per-minute costs, bill clients under your own branded subscription tiers, and manage separate client portals/analytics without building that billing and portal infrastructure yourself. Retell itself does not ship a native reseller/white-label platform, so this (or an equivalent) becomes relevant once we're past the pilot client and templating for scale. **Do not build this in Phase 1 — flagged here so it's not forgotten.**

---

## 3. Build Order — Step by Step

Build in this exact order. Each step produces something testable before moving to the next.

### **Phase 0 — Foundations (Day 1)**
1. Register/verify a Twilio account. Buy one local number (602 for Phoenix, 520 for Tucson) to use as the internal test line.
2. Create a Retell AI account (new accounts get $10 free credit + 20 free concurrent calls + 10 free knowledge bases — enough to build and test without spending). Connect the Twilio number to Retell via BYOC/SIP trunking.
3. Create a Trigger.dev account + new project (`flipkicklabs-ai-receptionist`). Connect it to a GitHub repo.
4. Provision a Neon project. Build the initial schema: `clients`, `calls`, `leads`, `appointments` tables, each carrying a `client_id` foreign key so the schema is multi-tenant from day one — this becomes the reusable template every future client plugs into.

### **Phase 1 — Core Voice Agent (Days 1–3)**
5. In Retell, build the base agent using the HVAC persona and triage logic from the Persona & Template doc:
   - System prompt defining persona ("You are the receptionist for [Company Name], an HVAC company in [Phoenix/Tucson]...")
   - HVAC-specific intent classification: Priority 1 (emergency) / Priority 2 (same-day/urgent) / Priority 3 (routine) / Priority 4 (non-service)
   - Required fields to collect per priority tier (see Persona & Template doc, Section 4)
   - Select a voice from Retell's library (ElevenLabs voice option, warm/calm/competent tone per persona spec)
6. Connect Retell's LLM slot to Claude.
7. Test with real calls to the Twilio test number, run against the 10 test scripts in the Universal Test Profile (Desert Comfort HVAC). Iterate on the prompt until intent classification and data collection are reliable.

### **Phase 2 — Trigger.dev Workflow Backbone (Days 3–6)**
8. Build `on-call-completed` task in Trigger.dev, triggered by Retell's post-call webhook. This is the spine — every call ends here.
9. Inside that task, branch by intent:
   - **Booking-ready lead (P2/P3)** → call Google Calendar API to check availability → book appointment → confirmation SMS to caller
   - **Emergency/urgent (P1)** → use a Trigger.dev **waitpoint**: send owner an SMS/Slack alert with call summary and "approve" link, pause the task, resume once owner responds (or auto-timeout and just book it if no response in X minutes)
   - **General inquiry / non-service (P4)** → log to Neon only, no booking action
10. Write every call record (transcript, intent, priority tier, outcome, timestamp) to Neon regardless of branch — this is the audit trail and the thing clients will trust the product because of.

### **Phase 3 — Missed Call Text-Back (Days 6–7)**
11. Separate, simpler Trigger.dev task: `on-missed-call`, triggered by a Twilio webhook when a call goes unanswered or hits voicemail without the Retell agent picking up (e.g., during an outage or outside the AI agent's active window).
12. Sends an immediate SMS: "Sorry we missed your call! This is [Company] — how can we help? Reply here or call back and our AI assistant can book you in."
13. Reply handling: incoming SMS replies route to a lightweight Trigger.dev task that either answers FAQ-style questions (via Claude) or hands off "please call us back, an agent will help you book" for anything complex.

### **Phase 4 — Owner Tools (Days 7–9)**
14. Daily digest task (Trigger.dev scheduled/cron trigger): every evening, pull the day's records from Neon, summarize with Claude, send owner a text or email digest — calls received, jobs booked, anything needing follow-up.
15. Simple escalation path: if the AI agent can't classify intent confidently or the caller asks for a human, warm-transfer live to the owner's cell via Retell's native transfer feature.

### **Phase 5 — Per-Client Packaging (Days 9–12)**
16. Turn the whole thing into a repeatable template:
   - Retell agent = clone-and-customize per client (persona, business hours, service area, pricing rules — using the Customization Template from the Persona & Template doc)
   - Neon schema = already multi-tenant (`client_id` on every row) — no per-client duplication needed, just insert a new `clients` row
   - Trigger.dev tasks = already parameterized by `clientId` — one codebase serves every client
   - New Twilio number purchased and provisioned per client, connected to a new Retell agent via BYOC
17. Build a lightweight onboarding checklist/script so a new client can be spun up in under an hour.
18. **Revisit the VoiceAIWrapper flag from Section 2 here** — evaluate whether a white-label billing/portal layer is worth adding once there are enough clients to justify it.

### **Phase 6 — Testing & Launch (Days 12–14)**
19. Run the 10 test call scripts from the Universal Test Profile against each new client's tuned agent, plus edge cases: rude callers, wrong numbers, multiple issues in one call, callers who want a human immediately, after-hours emergency calls.
20. Confirm SMS deliverability, calendar booking accuracy, and Neon logging under load (run 5–10 calls back to back).
21. Soft-launch with one pilot HVAC client before selling broadly.

---

## 4. Detailed Workflow Map (Every Node, In Order)

```
[Inbound Call to Twilio Number]
        │
        ▼
[Twilio routes to Retell AI Agent via BYOC/SIP]
        │
        ▼
[Retell Agent answers, greets caller, runs conversation]
        │  (uses Claude as reasoning LLM, ElevenLabs voice via Retell's voice library)
        ▼
[Call ends] → Retell fires webhook → Trigger.dev: `on-call-completed` task
        │
        ▼
[Task: parse transcript + structured data from Retell webhook payload]
        │
        ▼
[Task: classify intent — HVAC priority tiers] ─┬──────────────┬────────────────┐
        │                                       │              │                │
        ▼                                       ▼              ▼                ▼
  P2/P3 BOOKING-READY                    P1 EMERGENCY    EXISTING CUSTOMER   P4 GENERAL/NON-SERVICE
        │                                       │              │                │
        ▼                                       ▼              ▼                ▼
[Check Google Calendar]           [Waitpoint: notify      [Route to relevant   [Log to Neon
        │                          owner via SMS/Slack,     record, flag        only, no action]
        ▼                          pause task]              for owner]
[Book appointment]                        │
        │                                 ▼
        ▼                        [Owner responds/approves
[SMS confirmation to                     or timeout elapses]
 caller]                                  │
        │                                 ▼
        ▼                        [Auto-book OR owner
[Write to Neon:                          calls back manually]
 appointments table]                      │
        │                                 ▼
        └──────────────► [Write to Neon: calls table] ◄──────────────┘
                                     │
                                     ▼
                        [End of per-call workflow]

─────────────────────────────────────────────────────────

[SEPARATE PATH — Missed Call]
[Call rings, not answered/agent unavailable]
        │
        ▼
[Twilio webhook: call status = no-answer] → Trigger.dev: `on-missed-call` task
        │
        ▼
[Send SMS text-back to caller immediately]
        │
        ▼
[Log missed call to Neon]
        │
        ▼
[If caller replies via SMS] → Trigger.dev: `on-sms-reply` task
        │
        ▼
[Claude answers FAQ or prompts caller to call back / book online]

─────────────────────────────────────────────────────────

[SEPARATE PATH — Daily Digest]
[Trigger.dev scheduled task, runs 6pm daily per client]
        │
        ▼
[Pull day's records from Neon, filtered by client_id]
        │
        ▼
[Claude summarizes: calls, bookings, follow-ups needed]
        │
        ▼
[Send digest via SMS/email to owner]
```

---

## 5. What to Hand Fable 5, Section by Section

Recommended order to paste into Fable 5 for actual code generation:

1. **Section 2 (stack table)** — first message, so Fable 5 knows every tool/API involved before writing anything.
2. **Section 4, "Separate Path — Missed Call"** — build this first even though it's Phase 3 above. It's the simplest complete workflow and gets a real, sellable v0 fastest (sellable as "missed call text-back" alone before the full AI receptionist is done).
3. **Section 4, main call flow, BOOKING-READY branch only** — second build target. Get one happy path fully working end-to-end before adding branches.
4. **Section 4, EMERGENCY/URGENT branch (waitpoint)** — third; this is the one Trigger.dev-specific pattern (waitpoints) worth its own focused session with Fable 5.
5. **Section 4, Daily Digest path** — quick win, mostly reusing pieces already built.
6. **Phase 5 (multi-client templating)** — do this last, only once one client's version works end-to-end. Don't build for multi-tenancy before proving single-tenant, even though the Neon schema is multi-tenant-ready from day one.

---

## 6. Open Decisions Before Building

- **Business hours vs. 24/7 AI:** does the agent run all the time, or only after-hours/overflow? (Affects call routing logic in Twilio.)
- **Booking authority:** should the AI ever auto-book P1 emergencies without owner approval, or does every emergency need a human nod first? (Affects how much we lean on Trigger.dev waitpoints.)
- **Pricing model to client:** flat monthly vs. per-minute pass-through — decide before building the digest/reporting, since it affects what needs to be tracked. Price against the real ~$0.15–0.20/min blended Retell cost, not the $0.07/min headline rate.
- **Reseller/white-label tooling (VoiceAIWrapper or equivalent):** deferred to Phase 5 — flagged in Section 2, revisit once there's more than one paying client.

---

*Document version 2 — HVAC-only. Updated to reflect Neon (not Airtable) as the database and Retell + Twilio BYOC (not a separate ElevenLabs integration) as the voice/telephony layer. Do not generalize to other trades without an explicit new project.*
