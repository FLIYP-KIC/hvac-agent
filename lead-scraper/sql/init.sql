-- ============================================================================
-- LEADS DATABASE — Neon project 1 ("hvac-leads"), PROSPECTS ONLY.
-- Run once: psql "$NEON_DATABASE_URL" -f lead-scraper/sql/init.sql
-- The operational client DB is a SEPARATE Neon project — never mixed (D21b).
-- ============================================================================

CREATE TABLE IF NOT EXISTS businesses (
  place_id        text PRIMARY KEY,           -- the dedup key; upsert-only writes
  name            text NOT NULL,
  address         text,
  zip_code        text,                       -- regex off formattedAddress; NULL when unparseable
  phone           text,
  website         text,
  business_status text,
  town            text NOT NULL,
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  enriched_at     timestamptz
);
CREATE INDEX IF NOT EXISTS businesses_town_idx ON businesses (town);
CREATE INDEX IF NOT EXISTS businesses_website_idx ON businesses (place_id) WHERE website IS NOT NULL;

-- Parsed Firecrawl output — separate table, not more columns on businesses
-- (TASKS.md Task 5).
CREATE TABLE IF NOT EXISTS enrichment (
  place_id   text PRIMARY KEY REFERENCES businesses(place_id),
  data       jsonb NOT NULL,                  -- services_mentioned, has_clickable_phone, has_contact_form
  scraped_at timestamptz NOT NULL DEFAULT now()
);

-- Phase 2 grader: one row PER GRADING RUN so re-grading keeps history.
CREATE TABLE IF NOT EXISTS website_grades (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  place_id              text NOT NULL REFERENCES businesses(place_id),
  graded_at             timestamptz NOT NULL DEFAULT now(),
  performance_score     numeric,
  seo_score             numeric,
  accessibility_score   numeric,
  best_practices_score  numeric,
  overall_grade         text CHECK (overall_grade IN ('A','B','C','D','F')),
  has_clickable_phone   boolean,
  has_contact_form      boolean,
  raw_json              jsonb
);
CREATE INDEX IF NOT EXISTS website_grades_place_idx ON website_grades (place_id, graded_at DESC);
