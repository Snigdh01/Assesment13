import math

import pytest

from app.geo import EARTH_RADIUS_KM, area_stats, haversine_km, rank_within_radius
from app.models import Candidate


def test_zero_distance():
    assert haversine_km(23.2599, 77.4126, 23.2599, 77.4126) == 0


def test_known_distance_bhopal_to_indore():
    # Bhopal (23.2599, 77.4126) -> Indore (22.7196, 75.8577) is ~ 170 km great-circle
    d = haversine_km(23.2599, 77.4126, 22.7196, 75.8577)
    assert 165 < d < 175


def test_one_degree_of_latitude_is_about_111km():
    assert math.isclose(haversine_km(0, 0, 1, 0), 2 * math.pi * EARTH_RADIUS_KM / 360, rel_tol=1e-9)


def test_symmetry_and_antimeridian():
    assert math.isclose(haversine_km(10, 179.9, 10, -179.9), haversine_km(10, -179.9, 10, 179.9))
    assert haversine_km(10, 179.9, 10, -179.9) < 25     # crosses the date line, must not be ~40,000 km


def test_rank_filters_sorts_and_limits():
    cands = [Candidate(id="far", lat=23.5, lng=77.4, rent=10000), Candidate(id="near", lat=23.261, lng=77.413, rent=20000),
             Candidate(id="mid", lat=23.28, lng=77.42, rent=30000)]
    hits = rank_within_radius((23.2599, 77.4126), 5, cands)
    assert [c.id for c, _ in hits] == ["near", "mid"]
    assert len(rank_within_radius((23.2599, 77.4126), 5, cands, max_results=1)) == 1


def test_area_stats_and_empty():
    assert area_stats([])["count"] == 0
    hits = [(Candidate(id="a", lat=0, lng=0, rent=100), 1.0), (Candidate(id="b", lat=0, lng=0, rent=300), 3.0)]
    s = area_stats(hits)
    assert s["avg_rent"] == 200 and s["median_rent"] == 200 and s["avg_distance_km"] == 2.0


def test_ties_are_deterministic():
    cands = [Candidate(id=i, lat=1, lng=1, rent=1) for i in ("b", "a", "c")]
    assert [c.id for c, _ in rank_within_radius((1, 1), 1, cands)] == ["a", "b", "c"]
