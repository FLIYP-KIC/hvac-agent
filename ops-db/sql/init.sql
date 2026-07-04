-- ============================================================================
-- OPERATIONS DATABASE — Neon project 2 ("hvac-operations")
-- Run once: psql "$NEON_DATABASE_URL_OPS" -f ops-db/sql/init.sql
--
-- HARD RULE: this is the paying-clients operational DB. The lead-scraper's
-- prospects DB is a SEPARATE Neon project with separate credentials (D21b).
-- Every table carries client_id — multi-tenant from day one (Build Plan §Phase 0).
-- Retention windows per SECURITY.md §3 are enforced by the retention-purge task.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- One row per paying HVAC company. The row IS the onboarding footprint:
-- everything client-specific lives in config (validated by shared/config zod
-- schema) — no per-client code, ever.
CREATE TABLE IF NOT EXISTS clients (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name   text NOT NULL,
  twilio_number  text NOT NULL UNIQUE,          -- E.164
  status         text NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active', 'paused', 'inactive', 'canary')),
  timezone       text NOT NULL DEFAULT 'America/Phoenix',  -- IANA (D15)
  config         jsonb NOT NULL,                -- shared/config ClientConfig
  paused_until   timestamptz,                   -- owner PAUSE TODAY command (D17)
  last_digest_date text,                        -- "YYYY-MM-DD" local; once-per-day guard
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Owner CLOSED <date> command + onboarding holiday list (D15/D17).
CREATE TABLE IF NOT EXISTS client_closures (
  client_id  uuid NOT NULL REFERENCES clients(id),
  closed_on  date NOT NULL,
  reason     text,
  PRIMARY KEY (client_id, closed_on)
);

-- Idempotency ledger (D14): first INSERT wins, retries no-op.
CREATE TABLE IF NOT EXISTS webhook_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL,                   -- e.g. 'twilio.call-status', 'retell.call-completed'
  external_id  text NOT NULL,                   -- CallSid / MessageSid / Retell call id
  received_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, external_id)
);

-- One active SMS thread per (client, caller) — D14.
CREATE TABLE IF NOT EXISTS conversations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id        uuid NOT NULL REFERENCES clients(id),
  caller_number    text NOT NULL,
  state            text NOT NULL DEFAULT 'open'
                   CHECK (state IN ('open','awaiting_reply','booked','escalated',
                                    'routed','unconverted','closed')),
  priority_tier    text CHECK (priority_tier IN ('P1','P2','P3','P4')),
  nudge_sent       boolean NOT NULL DEFAULT false,
  suspicion_flags  text[] NOT NULL DEFAULT '{}',  -- SECURITY.md §1.7: flag, don't block
  opened_at        timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz,
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_active_uniq
  ON conversations (client_id, caller_number)
  WHERE state IN ('open', 'awaiting_reply');
CREATE INDEX IF NOT EXISTS conversations_client_opened_idx
  ON conversations (client_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS missed_calls (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      uuid NOT NULL REFERENCES clients(id),
  conversation_id uuid REFERENCES conversations(id),
  caller_number  text NOT NULL,
  call_sid       text NOT NULL UNIQUE,          -- idempotency anchor
  received_at    timestamptz NOT NULL DEFAULT now(),
  resolved       boolean NOT NULL DEFAULT false,
  priority_tier  text CHECK (priority_tier IN ('P1','P2','P3','P4'))
);
CREATE INDEX IF NOT EXISTS missed_calls_client_idx ON missed_calls (client_id, received_at DESC);

-- Voice-agent call records (the audit trail clients trust the product for).
-- transcript is purged after 90d (SECURITY.md §3); booking facts live in appointments.
CREATE TABLE IF NOT EXISTS calls (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id         uuid NOT NULL REFERENCES clients(id),
  retell_call_id    text NOT NULL UNIQUE,
  caller_number     text,
  started_at        timestamptz,
  ended_at          timestamptz,
  transcript        text,
  model_tier        text CHECK (model_tier IN ('P1','P2','P3','P4')),
  regex_tier        text CHECK (regex_tier IN ('P1','P2','P3','P4')),
  final_tier        text CHECK (final_tier IN ('P1','P2','P3','P4')),
  outcome           text CHECK (outcome IN ('booked','escalated','routed','transferred',
                                            'unresolved','out_of_scope')),
  vulnerable_person boolean,                    -- BOOLEAN ONLY, never free text (D10)
  recording_url     text,                       -- Retell-hosted; 30d retention there
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calls_client_idx ON calls (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sms_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       uuid NOT NULL REFERENCES clients(id),
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  direction       text NOT NULL CHECK (direction IN ('in','out')),
  body            text NOT NULL,                -- purged after 90d
  segment_count   int NOT NULL,                 -- message-length discipline is auditable
  message_sid     text UNIQUE,                  -- null until provider accepts
  sent_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sms_messages_conv_idx ON sms_messages (conversation_id, sent_at);

CREATE TABLE IF NOT EXISTS appointments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id         uuid NOT NULL REFERENCES clients(id),
  conversation_id   uuid REFERENCES conversations(id),
  call_id           uuid REFERENCES calls(id),
  caller_number     text NOT NULL,
  slot_start        timestamptz NOT NULL,
  slot_end          timestamptz NOT NULL,
  tech_calendar_id  text NOT NULL,
  calendar_event_id text,
  status            text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
  reminder_sent     boolean NOT NULL DEFAULT false,
  booked_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS appointments_client_idx ON appointments (client_id, slot_start);

-- P1 escalation chains (D8): chain copied from config at creation, walked hop by hop.
CREATE TABLE IF NOT EXISTS escalations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       uuid NOT NULL REFERENCES clients(id),
  source          text NOT NULL CHECK (source IN ('voice','sms','canary')),
  conversation_id uuid REFERENCES conversations(id),
  call_id         uuid REFERENCES calls(id),
  caller_number   text NOT NULL,
  summary         text NOT NULL,                -- what the on-call tech is told
  chain           jsonb NOT NULL,               -- [{label, phone, timeout_minutes}, ...]
  current_hop     int NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','acknowledged','exhausted','auto_booked')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by text
);
CREATE INDEX IF NOT EXISTS escalations_client_idx ON escalations (client_id, created_at DESC);

-- Cost metering (D11).
CREATE TABLE IF NOT EXISTS usage_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id   uuid NOT NULL REFERENCES clients(id),
  kind        text NOT NULL CHECK (kind IN ('voice_minutes','sms_segment','llm_call')),
  quantity    numeric NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  meta        jsonb
);
CREATE INDEX IF NOT EXISTS usage_events_client_day_idx ON usage_events (client_id, occurred_at);

-- Operational + security event log (SECURITY.md §1.7/§2, OBSERVABILITY.md).
CREATE TABLE IF NOT EXISTS ops_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id   uuid REFERENCES clients(id),      -- nullable: platform-level events
  severity    text NOT NULL CHECK (severity IN ('info','warn','error','security')),
  kind        text NOT NULL,                    -- e.g. 'webhook.bad_signature', 'injection.flagged'
  detail      jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_events_kind_idx ON ops_events (kind, occurred_at DESC);

-- Synthetic canary results (OBSERVABILITY.md layer 3).
CREATE TABLE IF NOT EXISTS canary_runs (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ran_at  timestamptz NOT NULL DEFAULT now(),
  passed  boolean NOT NULL,
  steps   jsonb NOT NULL                        -- [{step, ok, detail}, ...]
);

-- Dead-man's-switch heartbeat (OBSERVABILITY.md layer 1).
CREATE TABLE IF NOT EXISTS heartbeats (
  name    text PRIMARY KEY,
  beat_at timestamptz NOT NULL DEFAULT now()
);
