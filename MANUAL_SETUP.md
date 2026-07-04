# MANUAL_SETUP.md — Every Human Step

Everything the owner must do personally (accounts, numbers, registrations). **Code never blocks
on these** — everything is built against env-var placeholders; fill values in `.env` whenever
each step completes. Items marked ⏳ have real lead time — start them early.

## A. One-time platform accounts (pilot)

| # | Step | Output → env var | Notes |
|---|---|---|---|
| A1 | Create Twilio account, note SID/token | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | |
| A2 | Buy **toll-free** number for prototyping | number in `clients` seed row | No A2P fee, but see A3 |
| A3 | ⏳ **Toll-free SMS verification** | — | Required before meaningful SMS traffic (unverified TF is carrier-blocked). Days–weeks. Submit immediately after A2. |
| A4 | Create Messaging Service, attach TF number, **enable built-in opt-out** | `TWILIO_MESSAGING_SERVICE_SID` | Opt-out handling is Twilio's, never ours |
| A5 | Set Twilio **geo-permissions to US/CA only** | — | SMS-pumping defense (SECURITY.md §2) |
| A6 | Create **TwiML Bin**: forward to owner cell → voicemail | Bin URL referenced in Twilio config | The D13 total-outage fallback; lives entirely in Twilio |
| A7 | Create Retell account ($10 credit, 20 concurrent free) | `RETELL_API_KEY` | |
| A8 | Retell webhook secret (dashboard) | `RETELL_WEBHOOK_SECRET` | |
| A9 | Create Trigger.dev account + project `flipkicklabs-ai-receptionist`, connect this repo | `TRIGGER_SECRET_KEY`, `TRIGGER_PROJECT_REF` | |
| A10 | Create **Neon project #2 “hvac-operations”**, run `ops-db/sql/init.sql` | `NEON_DATABASE_URL_OPS` | Separate from the scraper's project — never share credentials |
| A11 | Anthropic API key | `ANTHROPIC_API_KEY` | SMS classification + digests only |
| A12 | Google Cloud: enable Calendar API, create **service account**, download JSON key | `GOOGLE_CALENDAR_CREDENTIALS` | |
| A13 | Share the pilot Google Calendar with the service-account email (Make changes to events) | calendar ID in `clients` seed row | Pilot uses **our own** calendar (D16) |
| A14 | Deploy gateway (any Node host), note public URL | `GATEWAY_BASE_URL` | Point Twilio + Retell webhooks at it |
| A15 | Set your alert phone | `OPS_ALERT_CONTACT` | Dead-man's-switch / failure SMS target (D12) |

## B. Lead-scraper accounts (independent of A)

| # | Step | Output → env var |
|---|---|---|
| B1 | Neon project #1 “hvac-leads”, run `lead-scraper/sql/init.sql` | `NEON_DATABASE_URL_LEADS` |
| B2 | Google Cloud: enable **Places API (New)** + billing; key restricted to that API + host IP | `GOOGLE_MAPS_API_KEY` |
| B3 | PageSpeed Insights key (free tier), restricted | `PAGESPEED_API_KEY` |

## C. Stage-B upgrade (when the voice agent goes live on a number)

| # | Step | Notes |
|---|---|---|
| C1 | Create Twilio **elastic SIP trunk**; origination URI `sip:sip.retellai.com`; credentials/IP allowlist per Retell docs | |
| C2 | Move the client number from Programmable Voice onto the trunk | Stage A → Stage B switch |
| C3 | Set trunk **Disaster Recovery URL** to the A6 TwiML Bin | D13 |
| C4 | Import the number into Retell (E.164 + termination URI) | |
| C5 | Run `voice-agent` agent-generation script for the client, verify with a live test call | agent-as-code, D19 |

## D. Per-real-client onboarding (repeat for every paying client)

| # | Step | Notes |
|---|---|---|
| D1 | ⏳ Buy local number (602/520) + **A2P 10DLC registration** (~$20 one-time, brand + campaign vetting) | Start at contract signing — days–weeks |
| D2 | Client shares their Google Calendar(s) with the service account | One per tech (D16) |
| D3 | Fill the Customization Template (persona doc §6) → insert `clients` config row | The entire onboarding footprint is one row |
| D4 | Generate their Retell agent from the config row (C5 script) | |
| D5 | Capture how they actually book jobs (CRM? paper?) in onboarding notes | Future integration decision per D16 |
| D6 | Run the full test-script suite against their number before go-live | persona doc §5.1 + text-back §9 |
