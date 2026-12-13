from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Money = Decimal


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---- geospatial ----
class Origin(Strict):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class Candidate(Strict):
    id: str = Field(min_length=1, max_length=64)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    rent: float = Field(ge=0)
    bedrooms: int | None = Field(default=None, ge=0)


class GeoRankRequest(Strict):
    origin: Origin
    radius_km: float = Field(gt=0, le=200)
    candidates: list[Candidate] = Field(max_length=5000)
    max_results: int | None = Field(default=None, ge=1, le=500)


class GeoResult(BaseModel):
    id: str
    distance_km: float


class AreaStats(BaseModel):
    count: int
    avg_rent: float | None
    median_rent: float | None
    min_rent: float | None
    max_rent: float | None
    avg_distance_km: float | None


class GeoRankResponse(BaseModel):
    results: list[GeoResult]
    area: AreaStats


# ---- property analytics ----
class UnitIn(Strict):
    id: str
    status: Literal["vacant", "occupied", "maintenance"]
    monthly_rent: Money = Field(ge=0)


class LeaseIn(Strict):
    unit_id: str
    start_date: date
    end_date: date
    monthly_rent: Money = Field(ge=0)
    status: Literal["active", "expired", "terminated"]


class RentRowIn(Strict):
    due_date: date
    amount_due: Money = Field(ge=0)
    paid_amount: Money = Field(ge=0)
    status: Literal["pending", "partial", "paid", "overdue", "cancelled"]


class PropertyAnalyticsRequest(Strict):
    as_of: date
    cap_rate: float = Field(default=0.06, ge=0.01, le=0.25)
    units: list[UnitIn] = Field(max_length=5000)
    leases: list[LeaseIn] = Field(default_factory=list, max_length=20000)
    rent_schedule: list[RentRowIn] = Field(default_factory=list, max_length=100000)
    maintenance_costs: list[Money] = Field(default_factory=list, max_length=20000)


class PropertyAnalyticsResponse(BaseModel):
    as_of: date
    units_total: int
    units_occupied: int
    occupancy_rate: float
    potential_monthly_rent: float
    occupied_monthly_rent: float
    rent_collected_12m: float
    arrears_total: float
    arrears_count: int
    arrears_rate: float
    maintenance_cost_total: float
    annual_gross_rent: float
    net_operating_income: float
    estimated_valuation: float
    gross_yield_on_valuation: float | None
    assumptions: list[str]
