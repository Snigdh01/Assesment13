"""Geospatial helpers.

Approach (documented approximation): exact great-circle distance via the haversine formula on a spherical Earth
(R = 6371.0088 km, mean radius). Error vs. the WGS-84 ellipsoid is <= ~0.5%, which is fine for 'within N km' property search.
The Express API pre-filters candidates with an indexed lat/lng bounding box in PostgreSQL, so this service only
ranks a small candidate set.  PostGIS would be the production upgrade path (see docs/architecture.md, trade-offs).
"""
from __future__ import annotations

import math
import statistics
from typing import Iterable, Sequence

EARTH_RADIUS_KM = 6371.0088


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def rank_within_radius(origin: tuple[float, float], radius_km: float, candidates: Iterable, max_results: int | None = None):
    """Return [(id, distance_km)] sorted by distance (ties by id) and the matching candidates."""
    hits = []
    for c in candidates:
        d = haversine_km(origin[0], origin[1], c.lat, c.lng)
        if d <= radius_km:
            hits.append((c, d))
    hits.sort(key=lambda t: (t[1], t[0].id))
    if max_results:
        hits = hits[:max_results]
    return hits


def area_stats(hits: Sequence) -> dict:
    if not hits:
        return {"count": 0, "avg_rent": None, "median_rent": None, "min_rent": None, "max_rent": None, "avg_distance_km": None}
    rents = [c.rent for c, _ in hits]
    return {
        "count": len(hits),
        "avg_rent": round(sum(rents) / len(rents), 2),
        "median_rent": round(statistics.median(rents), 2),
        "min_rent": min(rents),
        "max_rent": max(rents),
        "avg_distance_km": round(sum(d for _, d in hits) / len(hits), 3),
    }
