from datetime import date
from decimal import Decimal

from app.analytics import compute_property_analytics
from app.models import PropertyAnalyticsRequest


def req(**over):
    base = dict(
        as_of="2026-06-15", cap_rate=0.06,
        units=[{"id": "u1", "status": "occupied", "monthly_rent": "20000"}, {"id": "u2", "status": "vacant", "monthly_rent": "10000"},
               {"id": "u3", "status": "occupied", "monthly_rent": "30000"}, {"id": "u4", "status": "maintenance", "monthly_rent": "10000"}],
        leases=[{"unit_id": "u1", "start_date": "2026-01-01", "end_date": "2026-12-31", "monthly_rent": "20000", "status": "active"},
                {"unit_id": "u3", "start_date": "2025-01-01", "end_date": "2026-03-31", "monthly_rent": "30000", "status": "expired"}],
        rent_schedule=[{"due_date": "2026-04-01", "amount_due": "20000", "paid_amount": "20000", "status": "paid"},
                       {"due_date": "2026-05-01", "amount_due": "20000", "paid_amount": "5000", "status": "partial"},
                       {"due_date": "2026-06-01", "amount_due": "20000", "paid_amount": "0", "status": "overdue"},
                       {"due_date": "2026-07-01", "amount_due": "20000", "paid_amount": "0", "status": "pending"},
                       {"due_date": "2026-03-01", "amount_due": "20000", "paid_amount": "0", "status": "cancelled"}],
        maintenance_costs=["12000", "8000.50"])
    base.update(over)
    return PropertyAnalyticsRequest(**base)


def test_occupancy_uses_active_lease_covering_date_only():
    r = compute_property_analytics(req())
    assert r.units_total == 4 and r.units_occupied == 1 and r.occupancy_rate == 0.25       # u3's lease expired, u3 flag is stale


def test_rents():
    r = compute_property_analytics(req())
    assert r.potential_monthly_rent == 70000 and r.occupied_monthly_rent == 20000


def test_arrears_excludes_future_cancelled_and_paid():
    r = compute_property_analytics(req())
    assert r.arrears_total == 15000 + 20000 and r.arrears_count == 2
    assert r.arrears_rate == round(35000 / 60000, 4)                    # due before as_of, excl. cancelled: 3 x 20000


def test_collected_12m():
    assert compute_property_analytics(req()).rent_collected_12m == 25000


def test_noi_valuation_yield():
    r = compute_property_analytics(req())
    assert r.annual_gross_rent == 240000 and r.maintenance_cost_total == 20000.5
    assert r.net_operating_income == 219999.5
    assert r.estimated_valuation == round(219999.5 / 0.06, 2)
    assert r.gross_yield_on_valuation == round(240000 / (219999.5 / 0.06), 4)
    assert len(r.assumptions) >= 5


def test_empty_property_does_not_divide_by_zero():
    r = compute_property_analytics(req(units=[], leases=[], rent_schedule=[], maintenance_costs=[]))
    assert r.occupancy_rate == 0 and r.arrears_rate == 0 and r.gross_yield_on_valuation is None and r.estimated_valuation == 0


def test_losses_do_not_produce_negative_valuation():
    r = compute_property_analytics(req(maintenance_costs=["999999"]))
    assert r.net_operating_income < 0 and r.estimated_valuation == 0


def test_decimal_precision():
    r = compute_property_analytics(req(units=[{"id": "u1", "status": "vacant", "monthly_rent": "0.10"}, {"id": "u2", "status": "vacant", "monthly_rent": "0.20"}],
                                       leases=[], rent_schedule=[], maintenance_costs=[]))
    assert r.potential_monthly_rent == 0.30
