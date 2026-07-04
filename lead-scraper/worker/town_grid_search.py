"""Main loop: 24 Phoenix-metro towns x 3 query templates -> Neon.

Run once per refresh (not a long-running service):
    docker compose run --rm lead_worker

Logs total API calls per run (cost visibility, TASKS.md Task 4) and warns on
any (town, template) combo that hits the 60-result cap — those towns need the
ZIP-subdivision follow-up pass (subdivide_town_by_zip) rather than re-querying.
"""

from __future__ import annotations

import logging
import sys

from db import business_row_from_place, connect, counts_by_town, upsert_businesses
from places_client import hit_result_cap, text_search

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
log = logging.getLogger("town_grid_search")

TOWNS: tuple[str, ...] = (
    "Phoenix", "Scottsdale", "Tempe", "Mesa", "Chandler", "Gilbert",
    "Glendale", "Peoria", "Surprise", "Avondale", "Goodyear", "Buckeye",
    "Queen Creek", "Maricopa", "Casa Grande", "Apache Junction",
    "Fountain Hills", "Paradise Valley", "Cave Creek", "Anthem",
    "Sun City", "El Mirage", "Litchfield Park", "Tolleson",
)

QUERY_TEMPLATES: tuple[str, ...] = (
    "HVAC contractor in {town}, AZ",
    "air conditioning repair in {town}, AZ",
    "AC installation company in {town}, AZ",
)


def build_query_grid() -> list[tuple[str, str]]:
    """(town, rendered query) for the full grid — 24 x 3 = 72 queries."""
    return [(town, template.format(town=town)) for town in TOWNS for template in QUERY_TEMPLATES]


def subdivide_town_by_zip(town: str, zip_codes: list[str]) -> list[tuple[str, str]]:
    """Follow-up queries for a capped town — one per ZIP, per TASKS.md Task 4.

    Deliberately a separate function, not inline in the main loop: run it
    manually for the specific towns the capped-run warning names.
    """
    return [
        (town, template.format(town=f"{town} {zip_code}"))
        for zip_code in zip_codes
        for template in QUERY_TEMPLATES
    ]


def run_grid(limit_towns: int | None = None) -> None:
    conn = connect()
    grid = build_query_grid()
    if limit_towns:
        allowed = set(TOWNS[:limit_towns])
        grid = [(t, q) for t, q in grid if t in allowed]
        log.info("smoke test mode: %d towns only", limit_towns)

    api_calls = 0
    capped: list[str] = []
    total_rows = 0
    for town, query in grid:
        places = text_search(query)
        api_calls += max(1, (len(places) + 19) // 20)
        if hit_result_cap(len(places)):
            capped.append(f"{town} :: {query}")
            log.warning("RESULT CAP HIT (%d): %s — subdivide this town by ZIP", len(places), query)
        rows = [business_row_from_place(p, town=town) for p in places if p.get("id")]
        total_rows += upsert_businesses(conn, rows)

    log.info("run complete: ~%d API calls, %d rows upserted (deduped by place_id)", api_calls, total_rows)
    for town, count in counts_by_town(conn):
        log.info("  %-20s %d", town, count)
        if count == 0:
            log.warning("  %s returned 0 — likely a query/naming issue, not an empty market", town)
    if capped:
        log.warning("towns needing ZIP subdivision follow-up: %s", "; ".join(capped))
    conn.close()


if __name__ == "__main__":
    smoke = "--smoke" in sys.argv  # 2-3 town smoke test before the full grid (TASKS.md Task 2)
    run_grid(limit_towns=3 if smoke else None)
