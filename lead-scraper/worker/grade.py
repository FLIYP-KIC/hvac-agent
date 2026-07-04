"""Phase 2 website grader — PageSpeed Insights, one row per grading run.

GATE (TASKS.md): do not RUN this until Phase 1 (tasks 1-8) is done and
verified — it depends on Phase 1's businesses rows existing and being correct.
The code ships now so nothing blocks later; running it early just finds no rows.

    docker compose run --rm lead_worker python grade.py

Reuses the website URLs Phase 1 collected and the enrichment markdown heuristics
(tel:/form checks) — no second crawl pass. Scores come from PageSpeed Insights
(free, 25k/day) rather than self-hosting Lighthouse.
"""

from __future__ import annotations

import json
import logging
import os
import time

import requests

from db import connect

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
log = logging.getLogger("grade")

PSI_URL = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
REGRADE_DAYS = 30  # sites don't change that often; sales tool, not monitoring
PACING_SECONDS = 1.5  # stay far under ~400/100s even on big batches

# Performance + SEO weighted higher: they map most directly to "will a customer
# find and use this site" (TASKS.md Phase 2 — weights fixed, never per-row).
WEIGHTS = {"performance": 0.35, "seo": 0.35, "accessibility": 0.15, "best_practices": 0.15}


def overall_score(performance: float, seo: float, accessibility: float, best_practices: float) -> float:
    return round(
        performance * WEIGHTS["performance"]
        + seo * WEIGHTS["seo"]
        + accessibility * WEIGHTS["accessibility"]
        + best_practices * WEIGHTS["best_practices"],
        1,
    )


def letter_grade(score: float) -> str:
    if score >= 90:
        return "A"
    if score >= 80:
        return "B"
    if score >= 70:
        return "C"
    if score >= 60:
        return "D"
    return "F"


def pagespeed(url: str, api_key: str, strategy: str = "mobile") -> dict[str, float]:
    response = requests.get(
        PSI_URL,
        params={
            "url": url,
            "key": api_key,
            "strategy": strategy,  # mobile first — most HVAC searches are mobile
            "category": ["performance", "seo", "accessibility", "best-practices"],
        },
        timeout=120,
    )
    response.raise_for_status()
    categories = response.json()["lighthouseResult"]["categories"]
    return {
        "performance": categories["performance"]["score"] * 100,
        "seo": categories["seo"]["score"] * 100,
        "accessibility": categories["accessibility"]["score"] * 100,
        "best_practices": categories["best-practices"]["score"] * 100,
    }


def run() -> None:
    api_key = os.environ.get("PAGESPEED_API_KEY")
    if not api_key:
        raise RuntimeError("PAGESPEED_API_KEY is not set — see MANUAL_SETUP.md B3")
    conn = connect()
    with conn.cursor() as cur:
        # Cache: skip anything graded in the last REGRADE_DAYS.
        cur.execute(
            """
            SELECT b.place_id, b.website,
                   COALESCE((e.data->>'has_clickable_phone')::boolean, false),
                   COALESCE((e.data->>'has_contact_form')::boolean, false)
              FROM businesses b
              LEFT JOIN enrichment e ON e.place_id = b.place_id
             WHERE b.website IS NOT NULL
               AND NOT EXISTS (
                 SELECT 1 FROM website_grades g
                  WHERE g.place_id = b.place_id
                    AND g.graded_at > now() - make_interval(days => %s))
            """,
            (REGRADE_DAYS,),
        )
        targets = cur.fetchall()

    log.info("grading %d websites (mobile strategy)", len(targets))
    ok = failed = 0
    for place_id, website, has_phone, has_form in targets:
        try:
            scores = pagespeed(website, api_key)
            composite = overall_score(**scores)
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO website_grades
                      (place_id, performance_score, seo_score, accessibility_score,
                       best_practices_score, overall_grade, has_clickable_phone,
                       has_contact_form, raw_json)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        place_id,
                        scores["performance"],
                        scores["seo"],
                        scores["accessibility"],
                        scores["best_practices"],
                        letter_grade(composite),
                        has_phone,
                        has_form,
                        json.dumps(scores),
                    ),
                )
            conn.commit()
            ok += 1
        except Exception as error:  # dead site, PSI timeout, robots-blocked
            conn.rollback()
            failed += 1
            log.warning("grade failed for %s (%s): %s", place_id, website, error)
        time.sleep(PACING_SECONDS)
    log.info("grading done: %d ok, %d failed (logged with URL, not silently dropped)", ok, failed)
    conn.close()


if __name__ == "__main__":
    run()
