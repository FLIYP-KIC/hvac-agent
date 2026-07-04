# HVAC Contact Scraper — Build Plan

## Purpose

This document scopes **one workflow only**: pulling HVAC business contact
info (name, address, phone, website) across the Phoenix metro area via the
Google Places API, storing it in Postgres organized by town, and optionally
enriching records by scraping each business's own website with Firecrawl.

**Out of scope for this doc:** the voice assistant and the missed-call
text-back automation. Those are separate systems with their own handoff docs
— don't pull related work into this build.

---

## Current State

This repo already contains a working skeleton. Claude Code should read these
before writing anything new:

| File | Purpose |
|---|---|
| `docker-compose.yml` | Self-hosted Firecrawl (redis, playwright-service, api, worker) + `lead_worker` service. Database is **Neon** (managed Postgres) — no local Postgres container |
| `.env.example` | Template for required secrets/config — copy to `.env`, never commit `.env` |
| `sql/init.sql` | `businesses` table schema — run once against Neon manually (`psql "$NEON_DATABASE_URL" -f sql/init.sql`), it does not auto-run since there's no local Postgres container to hook into |
| `worker/Dockerfile` | Python 3.12 image for the worker |
| `worker/requirements.txt` | requests, psycopg2-binary, python-dotenv, tenacity |
| `worker/places_client.py` | Places API (New) Text Search wrapper — field mask, retries, pagination |
| `worker/db.py` | Upsert-by-`place_id` logic, dedup, query helpers |
| `worker/town_grid_search.py` | Main loop: 24 Phoenix-metro towns × 3 query templates |
| `worker/enrich.py` | Firecrawl pass against each business's own website (not Google) |
| `README.md` | Setup/run instructions |

Treat this as the starting point, not a blank slate. Extend and harden it
rather than rewriting from scratch unless something here is actually wrong.

---

## Hard Constraints — do not violate

- **Never scrape Google Maps directly.** No Firecrawl (or any scraper)
  pointed at `google.com/maps` or Maps result pages. It violates Google's
  ToS and gets IP-blocked at scale. The Places API is the only sanctioned
  path to Google's business data.
- **Firecrawl only ever targets a business's own website.** Never Google,
  never a third-party directory scraped in bulk without checking its ToS.
- **Field mask discipline.** `places_client.py` requests Basic + Contact
  tier fields only (no ratings/reviews/photos). Adding Atmosphere-tier
  fields (`rating`, `userRatingCount`, photos) meaningfully raises
  per-request cost — only add them with an explicit reason.
- **Dedup by `place_id`.** The same business can surface under multiple
  towns (border overlap) or multiple query templates. `db.py`'s upsert
  already handles this — don't add logic that could create duplicate rows.
- **Never commit secrets.** `.env`, the raw `GOOGLE_MAPS_API_KEY`, and the
  Postgres password stay out of git. Confirm `.gitignore` covers this before
  the first commit.
- **Respect the 60-result cap.** Google Text Search returns at most 60
  results (20/page × 3 pages) per query regardless of how many businesses
  actually match. The script already logs a warning when a query hits this
  — see Task 4 below for the follow-up work that warning implies.

---

## Environment Variables

| Variable | Used by | Notes |
|---|---|---|
| `GOOGLE_MAPS_API_KEY` | `lead_worker` | Restrict in Google Cloud Console to Places API (New) + host IP |
| `NEON_DATABASE_URL` | `lead_worker` | Full Neon connection string, includes `sslmode=require`. Consider the pooled connection string if concurrent access grows later |
| `FIRECRAWL_API_URL` | `lead_worker` (enrich.py) | Points at the self-hosted `firecrawl-api` service |
| `PAGESPEED_API_KEY` | `lead_worker` (grade.py — Phase 2) | Free tier, 25,000 queries/day, restrict to PageSpeed Insights API only |

---

## Task Checklist

### 1. Infra
- [ ] Create the Neon project + database, grab the connection string (use the pooled endpoint if unsure — cheap insurance against connection-limit issues later)
- [ ] Run `sql/init.sql` against Neon once (`psql "$NEON_DATABASE_URL" -f sql/init.sql`) — confirm the `businesses` table exists via Neon's console before running any Python
- [ ] Confirm `docker compose up -d redis playwright-service firecrawl-api firecrawl-worker` brings up a healthy stack (no local `postgres` service anymore)
- [ ] Verify Firecrawl self-host image tags/env vars against the current [firecrawl repo](https://github.com/mendableai/firecrawl) — packaging has changed before, don't assume `docker-compose.yml` here is still accurate
- [ ] Add a `.gitignore` covering `.env`, `__pycache__/`, `*.pyc`
- [ ] Confirm `lead_worker` can reach both Neon (over the internet, not the compose network) and `firecrawl-api` (on the compose network)

### 2. Google Places API integration
- [ ] Provision and restrict the API key (Places API (New) only, IP-restricted)
- [ ] Run `town_grid_search.py` against **2–3 towns only** first as a smoke test before the full 24-town run — confirms field mask, auth, and schema all line up before spending the full query budget
- [ ] Confirm retry/backoff in `places_client.py` actually triggers correctly on a 429 (can simulate by dropping the API key temporarily)

### 3. Database layer
- [ ] Confirm `sql/init.sql` runs cleanly on first container boot (check `docker compose logs postgres`)
- [ ] Spot-check `db.py`'s upsert: search the same town twice and confirm row count doesn't double
- [ ] Decide whether `zip_code` extraction (regex off `formattedAddress`) is reliable enough, or whether it needs a fallback (Places API doesn't return ZIP directly from Text Search)

### 4. Town-grid search script
- [ ] Run the full 24-town × 3-template grid once and capture the "hit the result cap" warnings
- [ ] For any town that hits the cap, subdivide that town's query by ZIP code and re-run just that subset (this logic doesn't exist yet — build it as a follow-up function, not inline in the main loop)
- [ ] Log total API calls made per full run somewhere durable (even a simple counter to stdout is fine) so cost stays visible

### 5. Firecrawl enrichment
- [ ] Run `enrich.py` against a small batch first, confirm Firecrawl returns usable markdown for a few real HVAC company sites
- [ ] Replace the `TODO` in `enrich.py` with actual parsing: pull services offered / hours / staff names out of the scraped markdown
- [ ] Decide schema for parsed enrichment data — a separate `enrichment` table keyed on `place_id` is cleaner than adding more columns to `businesses`
- [ ] Handle sites that fail to scrape (dead links, JS-heavy sites Playwright can't render, timeouts) without killing the whole batch

### 6. GitHub / version control
- [ ] Initialize the repo (`git init`) if not already, first commit should exclude `.env`
- [ ] Push to GitHub
- [ ] (Optional) basic CI: lint the Python worker on push, nothing elaborate needed for a project this size

### 7. Documentation
- [ ] Keep `README.md` in sync as the enrichment schema and ZIP-subdivision logic land — it currently describes the pre-enrichment-parsing state
- [ ] Note the current town list and query templates in the README so it's obvious what's covered vs. not

### 8. Testing & validation
- [ ] After the first full run, spot-check 10–15 random rows against the actual Google Maps listing for accuracy (name/phone/address match)
- [ ] Check the Google Cloud billing dashboard against expected cost for the query volume run — catch field-mask mistakes early, before they compound across the full town grid
- [ ] Confirm `counts_by_town()` in `db.py` gives a sane distribution (a town returning 0 results usually means a query/naming issue, not an empty market)

---

## Phase 2: Website Grader (upsell tool)

**Do not start this until Phase 1 (Tasks 1–8 above) is done and verified.**
This is a separate concern layered on top of the same data — it scores each
business's existing website so a low score becomes a sales conversation
("your site scored a D on mobile performance — here's what we'd build
instead"). It reuses the same `businesses` table and the same website URLs
Phase 1 already collected; it does not need its own crawl pass.

**Why this design:** Firecrawl already visits each site during enrichment,
so the grader piggybacks on that pass rather than re-crawling. Scoring itself
comes from Google's PageSpeed Insights API (free, 25,000 queries/day with
your own key — plenty for this lead volume) rather than self-hosting
Lighthouse, which would mean maintaining a second headless-browser service
alongside the one Firecrawl already runs.

### Data model
- [ ] New table `website_grades` (not new columns on `businesses`) — keyed on `place_id`, one row per grading run, so re-grading over time doesn't overwrite history
  - `place_id`, `graded_at`, `performance_score`, `seo_score`, `accessibility_score`, `best_practices_score`, `overall_grade` (A–F), `has_clickable_phone`, `has_contact_form`, `raw_json`

### Scoring
- [ ] Provision a `PAGESPEED_API_KEY`, restrict it to PageSpeed Insights API only
- [ ] Build `worker/grade.py`: call PageSpeed Insights for each business with a website, mobile strategy first (most HVAC searches are mobile), desktop as a second call if budget allows
- [ ] Pull the four Lighthouse category scores out of the response (`lighthouseResult.categories.*.score`, 0–1 — multiply by 100)
- [ ] Add the heuristic checks that don't need a second API call — parse the markdown `enrich.py` already pulled from Firecrawl for a `tel:` link and for form-like content
- [ ] Derive `overall_grade` as a weighted composite (suggest weighting performance + SEO higher than accessibility/best-practices, since those two map most directly to "will a customer find and use this site") — pick weights, don't leave this arbitrary per-row
- [ ] Handle failures per-site (dead site, PageSpeed timeout, robots-blocked) without killing the batch — log and move on, same pattern as `enrich.py`

### Rate limits & cost
- [ ] Respect PageSpeed's published limits (25,000/day, ~400 per 100 seconds) — for a few hundred businesses this is a non-issue, but add basic pacing/backoff anyway so it doesn't silently start 500-erroring under load
- [ ] Cache: don't re-grade a site you graded in the last N days (define N — 30 days is reasonable for a sales tool, sites don't change that often)

### Explicitly out of scope for this phase
- **Turning scores into a sales-ready report/PDF to send prospects.** That's a
  presentation-layer concern, not a data-collection one — build it later,
  once you know what the sales pitch actually needs to say. Don't let this
  phase scope-creep into report generation.
- **Automatically emailing/notifying anyone about low scores.** That's the
  missed-call text-back / outreach system's territory, not this repo's.

### Definition of Done (Phase 2)
- Every business with a non-null `website` has at least one row in `website_grades`
- Failures are logged with the business name/URL, not silently dropped
- `overall_grade` is derived consistently (same weighting logic for every row, not hand-tuned per business)

---

## Definition of Done (for this workflow)

- `docker compose up` brings up the full stack without manual intervention
- `town_grid_search.py` runs end-to-end across all 24 towns, logging which (if any) hit the result cap
- Every row in `businesses` has a non-null `place_id`, `name`, and `town`
- No duplicate `place_id` rows exist after a full run
- `enrich.py` successfully updates `enriched_at` for businesses with a website, and failures are logged rather than crashing the batch
- `.env` and API keys are confirmed absent from git history before pushing

---

## Notes for Claude Code

- This repo's scope is the scraper (Phase 1) and the website grader
  (Phase 2). If a task seems to require building the voice assistant or the
  text-back automation, stop and flag it rather than assuming it's in scope
  — those are separate repos with their own handoff docs.
- Build Phase 1 to done and verified before starting Phase 2. They share a
  table, but grading depends on Phase 1's data existing and being correct.
- Prefer extending the existing files over rewriting them — the architecture
  (Places API → Neon, Firecrawl → business sites only, PageSpeed → grading)
  was a deliberate choice, not a placeholder.
- Ask before changing docker-compose networking, image tags, or the field
  mask in `places_client.py` — each of those has a cost or ToS reason behind
  the current setup.
