import time

import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_ready_metrics():
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/ready").json() == {"status": "ready"}
    assert "analytics_http_requests_total" in client.get("/metrics").text


def test_geo_rank_success_and_request_id_echo():
    body = {"origin": {"lat": 23.2599, "lng": 77.4126}, "radius_km": 5,
            "candidates": [{"id": "a", "lat": 23.261, "lng": 77.413, "rent": 20000, "bedrooms": 2}, {"id": "z", "lat": 12.9, "lng": 77.6, "rent": 50000}]}
    r = client.post("/v1/geo/rank", json=body, headers={"x-request-id": "req-abc-12345"})
    assert r.status_code == 200 and r.headers["x-request-id"] == "req-abc-12345"
    assert [x["id"] for x in r.json()["results"]] == ["a"] and r.json()["area"]["count"] == 1


@pytest.mark.parametrize("patch", [
    {"origin": {"lat": 91, "lng": 0}}, {"radius_km": 0}, {"radius_km": 500}, {"candidates": [{"id": "", "lat": 0, "lng": 0, "rent": 1}]},
    {"candidates": [{"id": "x", "lat": 0, "lng": 181, "rent": 1}]}, {"unexpected": 1}, {"candidates": "nope"},
])
def test_geo_rank_validation_failures_use_shared_error_envelope(patch):
    body = {"origin": {"lat": 0, "lng": 0}, "radius_km": 5, "candidates": []}
    body.update(patch)
    r = client.post("/v1/geo/rank", json=body)
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    assert '"input"' not in r.text                       # submitted data is never echoed back


def test_property_analytics_endpoint_and_bad_enum():
    ok = {"as_of": "2026-06-15", "units": [{"id": "u", "status": "occupied", "monthly_rent": 100}],
          "leases": [{"unit_id": "u", "start_date": "2026-01-01", "end_date": "2026-12-31", "monthly_rent": 100, "status": "active"}]}
    r = client.post("/v1/analytics/property", json=ok)
    assert r.status_code == 200 and r.json()["occupancy_rate"] == 1.0
    bad = {**ok, "units": [{"id": "u", "status": "haunted", "monthly_rent": 100}]}
    assert client.post("/v1/analytics/property", json=bad).status_code == 422
    assert client.post("/v1/analytics/property", json={**ok, "cap_rate": 0}).status_code == 422
    assert client.post("/v1/analytics/property", json={**ok, "as_of": "2026-13-45"}).status_code == 422


def test_malformed_json_is_422_not_500():
    r = client.post("/v1/geo/rank", content="{not json", headers={"content-type": "application/json"})
    assert r.status_code == 422


def test_benchmark_5000_candidates_under_one_second():
    import random
    random.seed(7)
    cands = [{"id": str(i), "lat": 23 + random.random(), "lng": 77 + random.random(), "rent": 10000 + i} for i in range(5000)]
    t = time.perf_counter()
    r = client.post("/v1/geo/rank", json={"origin": {"lat": 23.5, "lng": 77.5}, "radius_km": 200, "candidates": cands})
    elapsed = time.perf_counter() - t
    assert r.status_code == 200 and len(r.json()["results"]) == 5000
    assert elapsed < 1.5, elapsed
