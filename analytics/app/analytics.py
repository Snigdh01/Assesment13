"""Pure analytics functions (no I/O) so they are trivial to unit test. Money uses Decimal; outputs are rounded to 2dp."""
from __future__ import annotations

from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from .models import PropertyAnalyticsRequest, PropertyAnalyticsResponse

TWO = Decimal("0.01")
ASSUMPTIONS = [
    "Occupancy counts a unit as occupied on as_of only if an ACTIVE lease covers that date (start <= as_of <= end).",
    "Arrears = unpaid balance of instalments due strictly before as_of with status pending/partial/overdue; cancelled instalments are excluded.",
    "rent_collected_12m sums paid_amount of instalments due in the 12 months up to and including as_of.",
    "Maintenance costs supplied are treated as the trailing-12-month operating cost.",
    "Annual gross rent = currently occupied monthly rent x 12 (current vacancy is assumed to persist; no growth, no turnover).",
    "NOI = annual gross rent - maintenance costs (no taxes, insurance, management fees or financing costs).",
    "Estimated valuation = NOI / cap_rate (direct capitalisation). It is an INDICATOR for comparison, not an appraisal.",
]


def q(x: Decimal) -> float:
    return float(x.quantize(TWO, rounding=ROUND_HALF_UP))


def compute_property_analytics(req: PropertyAnalyticsRequest) -> PropertyAnalyticsResponse:
    as_of = req.as_of
    total = len(req.units)
    unit_ids = {u.id for u in req.units}
    covering = {}
    for lease in req.leases:
        if lease.status == "active" and lease.start_date <= as_of <= lease.end_date and lease.unit_id in unit_ids:
            covering.setdefault(lease.unit_id, lease)          # at most one per unit (DB guarantees no overlap)
    occupied = len(covering)
    potential = sum((u.monthly_rent for u in req.units), Decimal(0))
    occupied_rent = sum((l.monthly_rent for l in covering.values()), Decimal(0))

    window_start = as_of - timedelta(days=365)
    collected = sum((r.paid_amount for r in req.rent_schedule if window_start < r.due_date <= as_of and r.status != "cancelled"), Decimal(0))
    due_rows = [r for r in req.rent_schedule if r.due_date < as_of and r.status in ("pending", "partial", "overdue")]
    arrears = sum((max(r.amount_due - r.paid_amount, Decimal(0)) for r in due_rows), Decimal(0))
    due_to_date = sum((r.amount_due for r in req.rent_schedule if r.due_date < as_of and r.status != "cancelled"), Decimal(0))
    arrears_rate = (arrears / due_to_date) if due_to_date > 0 else Decimal(0)

    maint = sum(req.maintenance_costs, Decimal(0))
    gross = occupied_rent * 12
    noi = gross - maint
    cap = Decimal(str(req.cap_rate))
    valuation = max(noi, Decimal(0)) / cap
    gross_yield = (gross / valuation) if valuation > 0 else None

    return PropertyAnalyticsResponse(
        as_of=as_of, units_total=total, units_occupied=occupied,
        occupancy_rate=round(occupied / total, 4) if total else 0.0,
        potential_monthly_rent=q(potential), occupied_monthly_rent=q(occupied_rent),
        rent_collected_12m=q(collected), arrears_total=q(arrears), arrears_count=len(due_rows),
        arrears_rate=round(float(arrears_rate), 4), maintenance_cost_total=q(maint),
        annual_gross_rent=q(gross), net_operating_income=q(noi), estimated_valuation=q(valuation),
        gross_yield_on_valuation=round(float(gross_yield), 4) if gross_yield is not None else None,
        assumptions=ASSUMPTIONS,
    )
