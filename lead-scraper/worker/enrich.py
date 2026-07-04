"""Firecrawl enrichment pass — each business's OWN website, never Google.

    docker compose run --rm lead_worker python enrich.py

Hard constraint: FIRECRAWL_API_URL points at the self-hosted stack; targets are
only businesses.website values. Failures (dead links, JS-heavy sites, timeouts)
are logged per-site and never kill the batch.

Parsed fields are deterministic extractions from markdown. If an LLM is ever
added here, scraped content is untrusted input: closed output schema, data
extraction only — same pattern as SECURITY.md §1.8.
"""

from __future__ import annotations

import json
import logging
import os
import re

import requests

from db import businesses_with_websites, connect

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
log = logging.getLogger("enrich")

SERVICE_KEYWORDS = (
    "ac repair", "air conditioning repair", "ac installation", "furnace repair",
    "furnace installation", "heat pump", "mini-split", "mini split", "duct cleaning",
    "maintenance plan", "tune-up", "thermostat", "indoor air quality", "commercial hvac",
)

_TEL_RE = re.compile(r"tel:[+\d\-().\s]{7,}", re.IGNORECASE)
_FORM_HINTS = ("contact form", "request service", "schedule service", "get a quote", "book online")


def scrape_markdown(website: str) -> str:
    api = os.environ.get("FIRECRAWL_API_URL", "http://firecrawl-api:3002")
    response = requests.post(
        f"{api}/v1/scrape",
        json={"url": website, "formats": ["markdown"]},
        timeout=90,
    )
    response.raise_for_status()
    data = response.json()
    return (data.get("data") or {}).get("markdown") or ""


def parse_enrichment(markdown: str) -> dict[str, object]:
    """Deterministic extraction: services mentioned, tel: link, form-ish content."""
    lowered = markdown.lower()
    return {
        "services_mentioned": sorted({kw for kw in SERVICE_KEYWORDS if kw in lowered}),
        "has_clickable_phone": bool(_TEL_RE.search(markdown)),
        "has_contact_form": any(hint in lowered for hint in _FORM_HINTS),
        "content_length": len(markdown),
    }


def run() -> None:
    conn = connect()
    targets = businesses_with_websites(conn)
    log.info("enriching %d businesses with websites", len(targets))
    ok = failed = 0
    for place_id, website in targets:
        try:
            markdown = scrape_markdown(website)
            parsed = parse_enrichment(markdown)
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO enrichment (place_id, data)
                    VALUES (%s, %s)
                    ON CONFLICT (place_id) DO UPDATE SET data = EXCLUDED.data, scraped_at = now()
                    """,
                    (place_id, json.dumps(parsed)),
                )
                cur.execute(
                    "UPDATE businesses SET enriched_at = now() WHERE place_id = %s",
                    (place_id,),
                )
            conn.commit()
            ok += 1
        except Exception as error:  # per-site isolation — the batch survives
            conn.rollback()
            failed += 1
            log.warning("enrich failed for %s (%s): %s", place_id, website, error)
    log.info("enrichment done: %d ok, %d failed (logged, not fatal)", ok, failed)
    conn.close()


if __name__ == "__main__":
    run()
