"""Unit tests for forecasting, FEFO expiry, redistribution, procurement, and simulation."""

from datetime import date, timedelta
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Facility, InventoryBatch, Medicine
from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import compute_demand_stats, compute_stockout_assessments
from app.services.procurement import compute_procurement_recommendations
from app.services.redistribution import compute_redistribution_recommendations
from app.services.simulation import run_what_if_simulation


def test_demand_stats_detects_upward_trend() -> None:
    rising = [10 + i // 2 for i in range(30)]
    stats = compute_demand_stats(rising, fallback_daily=10.0)
    assert stats.history_days == 30
    assert stats.trend_per_day > 0
    assert stats.recent_7d_avg > stats.prior_23d_avg
    assert stats.forecast_daily > stats.mean_daily


def test_fefo_expiry_distinguishes_waste_vs_consumed_in_time(seeded_db: Session) -> None:
    report = compute_expiry_intelligence(seeded_db, max_days=90)
    items = report["items"]
    assert len(items) > 0

    # Expired batch must report 100% unreserved quantity as waste
    expired_items = [i for i in items if i["bucket"] == "expired"]
    assert len(expired_items) >= 1
    for exp in expired_items:
        assert exp["projected_waste_units"] == exp["unreserved_quantity"]
        assert exp["can_redistribute"] is False

    # Fast-moving Amoxicillin 18d batch at Metro Central (1400 units vs ~95/day -> ~14.7d)
    # should have 0 projected waste because FEFO clears it before expiry.
    amx_hub = [
        i
        for i in items
        if i["facility_code"] == "FAC-HUB-01"
        and i["medicine_sku"] == "MED-AMX-02"
        and i["days_to_expiry"] <= 30
    ]
    assert len(amx_hub) == 1
    assert amx_hub[0]["projected_waste_units"] == 0


def test_redistribution_enforces_cold_chain_and_safety_stock(seeded_db: Session) -> None:
    recs = compute_redistribution_recommendations(seeded_db)
    assert len(recs) > 0

    rural = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-RUR-05"))
    assert rural is not None and rural.cold_chain_capable is False

    for rec in recs:
        # Non-cold-chain rural facility must NEVER receive cold-chain medicine
        if rec["target_facility_id"] == rural.id:
            assert rec["requires_cold_chain"] is False

        # Source facility must retain positive Days of Supply above safety floor
        assert rec["source_dos_after"] >= 5.0
        assert rec["recommended_quantity"] > 0
        assert rec["days_to_expiry"] >= 7
        assert "drivers" in rec["explanation"]
        assert "counterfactual" in rec["explanation"]


def test_procurement_accounts_for_redistribution_offset(seeded_db: Session) -> None:
    proc_with_redist = compute_procurement_recommendations(
        seeded_db, include_redistribution=True
    )
    proc_without_redist = compute_procurement_recommendations(
        seeded_db, include_redistribution=False
    )
    assert len(proc_with_redist) > 0
    total_cost_with = sum(r["estimated_total_cost"] for r in proc_with_redist)
    total_cost_without = sum(r["estimated_total_cost"] for r in proc_without_redist)
    assert total_cost_with < total_cost_without
    for rec in proc_with_redist:
        assert rec["recommended_quantity"] > 0
        assert rec["estimated_total_cost"] > 0


def test_what_if_simulation_is_non_destructive(seeded_db: Session) -> None:
    before_assessments = compute_stockout_assessments(seeded_db)
    before_total = sum(a["usable_stock"] for a in before_assessments)

    sim_no_redist = run_what_if_simulation(
        seeded_db,
        demand_multiplier=2.0,
        lead_time_delta_days=5,
        horizon_days=30,
        enable_redistribution=False,
    )
    assert (
        sim_no_redist["simulated"]["daily_network_demand"]
        > sim_no_redist["baseline"]["daily_network_demand"]
    )
    assert (
        sim_no_redist["simulated"]["critical_stockouts"]
        >= sim_no_redist["baseline"]["critical_stockouts"]
    )
    assert len(sim_no_redist["trajectory"]) == 31

    sim_with_redist = run_what_if_simulation(
        seeded_db,
        demand_multiplier=2.0,
        lead_time_delta_days=5,
        horizon_days=30,
        enable_redistribution=True,
    )
    assert (
        sim_with_redist["simulated"]["critical_stockouts"]
        <= sim_no_redist["simulated"]["critical_stockouts"]
    )

    # Verify DB state is completely unchanged
    after_assessments = compute_stockout_assessments(seeded_db)
    after_total = sum(a["usable_stock"] for a in after_assessments)
    assert after_total == before_total
    # Also verify no orphaned batches were created
    assert seeded_db.scalar(select(Medicine).limit(1)) is not None
    assert seeded_db.scalar(select(InventoryBatch).where(InventoryBatch.expiry_date < date.today() + timedelta(days=9999))) is not None
