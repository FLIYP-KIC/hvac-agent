"""Google Places API (New) Text Search wrapper.

Hard constraints (TASKS.md):
- The Places API is the ONLY sanctioned path to Google's business data — this
  repo never scrapes Google Maps.
- Field mask stays in Basic + Contact tiers. Atmosphere fields (rating,
  userRatingCount, photos) meaningfully raise per-request cost — do not add
  them without an explicit reason (a test enforces this).
- Text Search returns at most 60 results (20/page x 3 pages) per query; the
  caller must treat 60 as "this town needs ZIP subdivision", not "done".
"""

from __future__ import annotations

import os
from typing import Any

import requests
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"

# Basic + Contact tier only — see module docstring.
FIELD_MASK = ",".join(
    [
        "places.id",
        "places.displayName",
        "places.formattedAddress",
        "places.nationalPhoneNumber",
        "places.websiteUri",
        "places.businessStatus",
        "nextPageToken",
    ]
)

RESULT_CAP = 60
PAGE_SIZE = 20


def hit_result_cap(result_count: int) -> bool:
    """60 results means the query surfaced fewer businesses than exist — subdivide by ZIP."""
    return result_count >= RESULT_CAP


def _is_retryable(error: BaseException) -> bool:
    if isinstance(error, requests.HTTPError) and error.response is not None:
        return error.response.status_code == 429 or error.response.status_code >= 500
    return isinstance(error, (requests.ConnectionError, requests.Timeout))


@retry(
    retry=retry_if_exception(_is_retryable),
    wait=wait_exponential(multiplier=2, min=2, max=60),
    stop=stop_after_attempt(5),
    reraise=True,
)
def _post(payload: dict[str, Any], api_key: str) -> dict[str, Any]:
    response = requests.post(
        SEARCH_URL,
        json=payload,
        headers={
            "X-Goog-Api-Key": api_key,
            "X-Goog-FieldMask": FIELD_MASK,
            "Content-Type": "application/json",
        },
        timeout=30,
    )
    response.raise_for_status()
    return response.json()


def text_search(query: str, api_key: str | None = None) -> list[dict[str, Any]]:
    """All pages (max 3) for one query. Returns raw place dicts."""
    key = api_key or os.environ.get("GOOGLE_MAPS_API_KEY")
    if not key:
        raise RuntimeError("GOOGLE_MAPS_API_KEY is not set — see MANUAL_SETUP.md B2")

    places: list[dict[str, Any]] = []
    page_token: str | None = None
    for _ in range(3):  # hard page cap
        payload: dict[str, Any] = {"textQuery": query, "pageSize": PAGE_SIZE}
        if page_token:
            payload["pageToken"] = page_token
        data = _post(payload, key)
        places.extend(data.get("places", []))
        page_token = data.get("nextPageToken")
        if not page_token:
            break
    return places
