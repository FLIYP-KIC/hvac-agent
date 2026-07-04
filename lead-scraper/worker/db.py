"""Neon (LEADS database) access — upsert-by-place_id dedup and query helpers.

Hard constraint: this module only ever sees NEON_DATABASE_URL / DATABASE_URL for
the PROSPECTS project (Neon project 1). The operational client DB is a separate
Neon project with separate credentials — never referenced here (DECISIONS D21b).

psycopg2 is imported lazily so pure helpers stay testable without the driver.
"""

from __future__ import annotations

import os
import re
from typing import Any, Optional

_ZIP_RE = re.compile(r"\b(\d{5})(?:-\d{4})?\b")


def extract_zip(formatted_address: str) -> Optional[str]:
    """Places Text Search doesn't return ZIP directly; regex off the address.

    TASKS.md Task 3 flags this as best-effort — rows without a parseable ZIP
    keep zip_code NULL rather than guessing.
    """
    match = _ZIP_RE.search(formatted_address or "")
    return match.group(1) if match else None


def business_row_from_place(place: dict[str, Any], town: str) -> dict[str, Any]:
    """Map a Places API (New) place payload to a businesses row dict."""
    place_id = place.get("id")
    if not place_id:
        raise ValueError("place payload has no id — refusing to create a row without a dedup key")
    formatted = place.get("formattedAddress", "") or ""
    return {
        "place_id": place_id,
        "name": (place.get("displayName") or {}).get("text"),
        "address": formatted or None,
        "zip_code": extract_zip(formatted),
        "phone": place.get("nationalPhoneNumber"),
        "website": place.get("websiteUri"),
        "business_status": place.get("businessStatus"),
        "town": town,
    }


_UPSERT_SQL = """
INSERT INTO businesses (place_id, name, address, zip_code, phone, website, business_status, town)
VALUES (%(place_id)s, %(name)s, %(address)s, %(zip_code)s, %(phone)s, %(website)s, %(business_status)s, %(town)s)
ON CONFLICT (place_id) DO UPDATE SET
  name = EXCLUDED.name,
  address = EXCLUDED.address,
  zip_code = EXCLUDED.zip_code,
  phone = EXCLUDED.phone,
  website = EXCLUDED.website,
  business_status = EXCLUDED.business_status,
  last_seen_at = now()
"""


def connect():  # type: ignore[no-untyped-def]
    """Lazy connection to the LEADS database."""
    import psycopg2  # local import: pure helpers must not require the driver

    url = os.environ.get("DATABASE_URL") or os.environ.get("NEON_DATABASE_URL")
    if not url:
        raise RuntimeError("NEON_DATABASE_URL is not set — see MANUAL_SETUP.md B1")
    return psycopg2.connect(url)


def upsert_businesses(conn, rows: list[dict[str, Any]]) -> int:  # type: ignore[no-untyped-def]
    """Dedup by place_id: a business under multiple towns/templates collapses to one row."""
    if not rows:
        return 0
    with conn.cursor() as cur:
        for row in rows:
            cur.execute(_UPSERT_SQL, row)
    conn.commit()
    return len(rows)


def counts_by_town(conn) -> list[tuple[str, int]]:  # type: ignore[no-untyped-def]
    """Sanity distribution — a town with 0 rows usually means a query problem."""
    with conn.cursor() as cur:
        cur.execute("SELECT town, COUNT(*) FROM businesses GROUP BY town ORDER BY town")
        return list(cur.fetchall())


def businesses_with_websites(conn, only_unenriched: bool = True) -> list[tuple[str, str]]:  # type: ignore[no-untyped-def]
    """(place_id, website) pairs for the enrichment pass."""
    where = "website IS NOT NULL" + (" AND enriched_at IS NULL" if only_unenriched else "")
    with conn.cursor() as cur:
        cur.execute(f"SELECT place_id, website FROM businesses WHERE {where}")
        return list(cur.fetchall())
