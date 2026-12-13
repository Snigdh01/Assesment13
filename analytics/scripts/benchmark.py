"""Correctness + performance benchmark for the geospatial ranking (Assessment 06). Run: python scripts/benchmark.py"""
import random, statistics, sys, time
sys.path.insert(0, ".")
from app.geo import haversine_km, rank_within_radius
from app.models import Candidate

random.seed(1)
N = 5000
cands = [Candidate(id=str(i), lat=23 + random.random(), lng=77 + random.random(), rent=10000 + i) for i in range(N)]
times = []
for _ in range(20):
    t = time.perf_counter(); hits = rank_within_radius((23.5, 77.5), 25, cands); times.append((time.perf_counter() - t) * 1000)
brute = sorted(((haversine_km(23.5, 77.5, c.lat, c.lng), c.id) for c in cands if haversine_km(23.5, 77.5, c.lat, c.lng) <= 25))
assert [c.id for c, _ in hits] == [i for _, i in brute], "ranking differs from brute-force reference"
print(f"candidates={N} hits={len(hits)} median={statistics.median(times):.2f}ms p95={sorted(times)[18]:.2f}ms  correctness: matches brute-force reference")
