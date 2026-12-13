"""PropertySphere analytics & geospatial service.

Owns NO business data: the Express API (system of record) sends read-only snapshots, this service only computes.
"""
from __future__ import annotations

import json
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .analytics import compute_property_analytics
from .geo import area_stats, rank_within_radius
from .models import (AreaStats, GeoRankRequest, GeoRankResponse, GeoResult, PropertyAnalyticsRequest, PropertyAnalyticsResponse)

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("analytics")
app = FastAPI(title="PropertySphere Analytics", version="1.0.0", docs_url="/docs", openapi_url="/openapi.json")
COUNTERS: dict[str, int] = {}


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:  # noqa: BLE001 - never leak internals
        log.exception(json.dumps({"level": "error", "msg": "unhandled", "requestId": rid}))
        response = JSONResponse(status_code=500, content={"error": {"code": "INTERNAL_ERROR", "message": "Something went wrong", "requestId": rid}})
    response.headers["x-request-id"] = rid
    key = f'{request.method} {request.url.path} {response.status_code}'
    COUNTERS[key] = COUNTERS.get(key, 0) + 1
    log.info(json.dumps({"level": "info", "msg": "request", "requestId": rid, "method": request.method, "path": request.url.path,
                         "status": response.status_code, "ms": round((time.perf_counter() - start) * 1000, 2)}))
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    # same envelope as the Express API; never echo the submitted input back
    details = [{"field": ".".join(str(p) for p in e["loc"] if p != "body"), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"error": {"code": "VALIDATION_ERROR", "message": "Request validation failed",
                                                              "details": details, "requestId": request.headers.get("x-request-id")}})


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    return {"status": "ready"}


@app.get("/metrics")
def metrics():
    lines = ["# TYPE analytics_http_requests_total counter"]
    for k, v in sorted(COUNTERS.items()):
        method, path, status = k.split(" ")
        lines.append(f'analytics_http_requests_total{{method="{method}",path="{path}",status="{status}"}} {v}')
    from fastapi.responses import PlainTextResponse
    return PlainTextResponse("\n".join(lines) + "\n")


@app.post("/v1/geo/rank", response_model=GeoRankResponse)
def geo_rank(req: GeoRankRequest) -> GeoRankResponse:
    hits = rank_within_radius((req.origin.lat, req.origin.lng), req.radius_km, req.candidates, req.max_results)
    return GeoRankResponse(results=[GeoResult(id=c.id, distance_km=round(d, 3)) for c, d in hits], area=AreaStats(**area_stats(hits)))


@app.post("/v1/analytics/property", response_model=PropertyAnalyticsResponse)
def property_analytics(req: PropertyAnalyticsRequest) -> PropertyAnalyticsResponse:
    return compute_property_analytics(req)
