# HVAC Leads Pipeline — Phoenix Metro

Pulls HVAC business leads from the Google Places API (New), organized by
town, into Neon (managed Postgres). Optionally enriches each lead by
scraping the business's *own* website with a self-hosted Firecrawl
instance, and grades each site with the PageSpeed Insights API as an
upsell tool (see `TASKS.md` Phase 2).

**This deliberately does not scrape Google Maps.** Scraping Google's Maps
UI/results violates their ToS and gets rate-limited/blocked fast. Firecrawl
is used only against ordinary business websites for enrichment.

## Setup

1. **Create the Neon database**
   - Create a project + database in Neon, grab the connection string
     (pooled endpoint if you expect concurrent access later)
   - Run the schema once: `psql "$NEON_DATABASE_URL" -f sql/init.sql`

2. **Get a Places API key**
   - Google Cloud Console → enable "Places API (New)"
   - Create an API key, restrict it to that API + your Docker host's IP
   - Billing must be enabled on the project (pay-as-you-go, per-field pricing)

3. **Configure environment**
   ```bash
   cp .env.example .env
   # edit .env: set NEON_DATABASE_URL and GOOGLE_MAPS_API_KEY
   ```

4. **Start the stack**
   ```bash
   docker compose up -d redis playwright-service firecrawl-api firecrawl-worker
   ```
   Then run the lead worker:
   ```bash
   docker compose run --rm lead_worker
   ```
   This runs `town_grid_search.py` once and exits (it's not a long-running
   service — re-run it whenever you want a refresh).

5. **Enrich leads (optional, separate pass)**
   ```bash
   docker compose run --rm lead_worker python enrich.py
   ```

6. **Grade websites (optional, Phase 2 — see TASKS.md)**
   ```bash
   docker compose run --rm lead_worker python grade.py
   ```
   Requires `PAGESPEED_API_KEY` in `.env`. Not yet built — scoped in
   `TASKS.md` for the Claude Code handoff.

## Notes / next steps

- **Firecrawl self-host images**: the `docker-compose.yml` here uses
  simplified service definitions. Check
  https://github.com/mendableai/firecrawl for the current official
  self-host compose file and image tags before relying on this in
  production — that packaging has changed over time.
- **Result cap**: any (town, query) combo that returns 60 results has
  more businesses than the query surfaced. The script prints a warning
  for these — subdivide that town by ZIP code and re-query just that ZIP.
- **Field mask**: `places_client.py` only requests Basic + Contact tier
  fields (no ratings/reviews/photos). Adding those fields will move you
  into the pricier Atmosphere tier — only add them if you actually plan
  to use them.
- **Dedup**: everything upserts on `place_id`, so a business showing up
  under multiple towns (e.g. near a border) or multiple query templates
  collapses into a single row automatically.
