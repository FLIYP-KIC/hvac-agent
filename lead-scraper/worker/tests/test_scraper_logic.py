"""Unit tests for the scraper's pure logic — no network, no DB driver needed."""

from db import business_row_from_place, extract_zip
from grade import letter_grade, overall_score
from places_client import FIELD_MASK, hit_result_cap
from town_grid_search import build_query_grid, TOWNS, QUERY_TEMPLATES


class TestZipExtraction:
    def test_extracts_zip_from_formatted_address(self):
        assert extract_zip("123 E Main St, Mesa, AZ 85201, USA") == "85201"

    def test_extracts_zip_plus_four(self):
        assert extract_zip("1 N Central Ave, Phoenix, AZ 85004-4429, USA") == "85004"

    def test_returns_none_when_no_zip(self):
        assert extract_zip("Somewhere, AZ, USA") is None


class TestBusinessRow:
    PLACE = {
        "id": "ChIJabc123",
        "displayName": {"text": "Desert Air LLC"},
        "formattedAddress": "42 W Elm St, Chandler, AZ 85225, USA",
        "nationalPhoneNumber": "(480) 555-0100",
        "websiteUri": "https://desertair.example.com",
        "businessStatus": "OPERATIONAL",
    }

    def test_maps_place_payload_to_row(self):
        row = business_row_from_place(self.PLACE, town="Chandler")
        assert row["place_id"] == "ChIJabc123"
        assert row["name"] == "Desert Air LLC"
        assert row["zip_code"] == "85225"
        assert row["town"] == "Chandler"
        assert row["website"] == "https://desertair.example.com"

    def test_missing_optional_fields_become_none(self):
        sparse = {"id": "x1", "displayName": {"text": "No Web Co"},
                  "formattedAddress": "9 Rd, Tempe, AZ 85281, USA"}
        row = business_row_from_place(sparse, town="Tempe")
        assert row["website"] is None
        assert row["phone"] is None

    def test_rejects_place_without_id(self):
        try:
            business_row_from_place({"displayName": {"text": "ghost"}}, town="Mesa")
            raise AssertionError("expected ValueError")
        except ValueError:
            pass


class TestResultCap:
    def test_60_results_hits_the_cap(self):
        assert hit_result_cap(60) is True

    def test_59_results_does_not(self):
        assert hit_result_cap(59) is False


class TestFieldMask:
    def test_mask_stays_in_basic_plus_contact_tiers(self):
        # Atmosphere-tier fields (ratings/reviews/photos) meaningfully raise
        # per-request cost — hard constraint in TASKS.md.
        for banned in ("rating", "userRatingCount", "photos", "reviews"):
            assert banned not in FIELD_MASK


class TestQueryGrid:
    def test_24_towns_by_3_templates(self):
        assert len(TOWNS) == 24
        assert len(QUERY_TEMPLATES) == 3
        grid = build_query_grid()
        assert len(grid) == 72
        assert len(set(grid)) == 72  # no duplicate queries


class TestGrading:
    def test_overall_score_weights_performance_and_seo_higher(self):
        # perf/seo map most directly to "will a customer find and use this site"
        score = overall_score(performance=100, seo=100, accessibility=0, best_practices=0)
        assert score == 70  # 0.35 + 0.35

    def test_letter_grades(self):
        assert letter_grade(95) == "A"
        assert letter_grade(85) == "B"
        assert letter_grade(75) == "C"
        assert letter_grade(65) == "D"
        assert letter_grade(30) == "F"
