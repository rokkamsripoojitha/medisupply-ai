"""Non-destructive what-if supply-chain scenario simulation engine."""

from collections import defaultdict
from datetime import date, timedelta
import math
from typing import Any
from sqlalchemy.orm import Session

from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import classify_stockout_risk, compute_stockout_assessments
from app.services.redistribution import compute_redistribution_recommendations


def run_what_if_simulation(
    db: Session,
    *,
    demand_multiplier: float = 1.0,
    lead_time_delta_days: int = 0,
    disrupted_facility_id: int | None = None,
    stock_reduction_pct: float = 0.0,
    category: str | None = None,
    medicine_id: int | None = None,
    horizon_days: int = 30,
    enable_redistribution: bool = True,
    today: date | None = None,
) -> dict[str, Any]:
    """Simulate demand shocks, supplier delays, and facility disruptions in memory."""
    ref_date = today or date.today()
    assessments = compute_stockout_assessments(db, today=ref_date)
    expiry_data = compute_expiry_intelligence(
        db, max_days=horizon_days, today=ref_date, precomputed_assessments=assessments
    )
    redist_recs = (
        compute_redistribution_recommendations(
            db, today=ref_date, precomputed_assessments=assessments
        )
        if enable_redistribution
        else []
    )

    # Filter if category or medicine specified
    filtered = [
        a
        for a in assessments
        if (category is None or a["category"] == category)
        and (medicine_id is None or a["medicine_id"] == medicine_id)
    ]

    redist_inbound: dict[tuple[int, int], int] = defaultdict(int)
    redist_outbound: dict[tuple[int, int], int] = defaultdict(int)
    if enable_redistribution:
        for r in redist_recs:
            if disrupted_facility_id is not None and r["source_facility_id"] == disrupted_facility_id:
                continue
            redist_inbound[(r["target_facility_id"], r["medicine_id"])] += r[
                "recommended_quantity"
            ]
            redist_outbound[(r["source_facility_id"], r["medicine_id"])] += r[
                "recommended_quantity"
            ]

    baseline_critical = 0
    baseline_high = 0
    baseline_total_stock = 0
    baseline_total_daily_demand = 0.0
    baseline_emergency_cost = 0.0

    sim_critical = 0
    sim_high = 0
    sim_total_stock = 0
    sim_total_daily_demand = 0.0
    sim_emergency_cost = 0.0
    sim_deficit_units = 0

    facility_impacts: dict[int, dict[str, Any]] = {}
    item_impacts: list[dict[str, Any]] = []

    for a in filtered:
        key = (a["facility_id"], a["medicine_id"])
        fid = a["facility_id"]

        if fid not in facility_impacts:
            facility_impacts[fid] = {
                "facility_id": fid,
                "facility_name": a["facility_name"],
                "baseline_at_risk": 0,
                "simulated_at_risk": 0,
                "baseline_avg_dos": [],
                "simulated_avg_dos": [],
                "projected_deficit_units": 0,
            }

        # Baseline accounting
        base_risk = a["risk_level"]
        if base_risk == "critical":
            baseline_critical += 1
        elif base_risk == "high":
            baseline_high += 1
        if base_risk in ("critical", "high"):
            facility_impacts[fid]["baseline_at_risk"] += 1
            base_shortfall = max(
                0,
                math.ceil(
                    (a["lead_time_days"] + a["safety_stock_days"]) * a["forecast_daily_demand"]
                    - (a["usable_stock"] + a["incoming_supply"])
                ),
            )
            baseline_emergency_cost += base_shortfall * a["unit_cost"]

        baseline_total_stock += a["usable_stock"]
        baseline_total_daily_demand += a["forecast_daily_demand"]
        facility_impacts[fid]["baseline_avg_dos"].append(min(60.0, a["days_of_supply"]))

        # Simulated parameters
        sim_daily = max(0.2, round(a["forecast_daily_demand"] * demand_multiplier, 2))
        sim_lead = max(1, a["lead_time_days"] + lead_time_delta_days)

        stock_factor = (
            max(0.0, 1.0 - (stock_reduction_pct / 100.0))
            if disrupted_facility_id == fid
            else 1.0
        )
        raw_sim_stock = int(math.floor(a["usable_stock"] * stock_factor))
        net_redist = redist_inbound.get(key, 0) - redist_outbound.get(key, 0)
        sim_stock = max(0, raw_sim_stock + net_redist)

        sim_dos = round(sim_stock / sim_daily, 1) if sim_daily > 0 else 999.0
        sim_risk = classify_stockout_risk(
            usable_stock=sim_stock,
            days_of_supply=sim_dos,
            lead_time_days=sim_lead,
            safety_stock_days=a["safety_stock_days"],
        )

        if sim_risk == "critical":
            sim_critical += 1
        elif sim_risk == "high":
            sim_high += 1
        if sim_risk in ("critical", "high"):
            facility_impacts[fid]["simulated_at_risk"] += 1

        horizon_need = math.ceil(sim_daily * horizon_days)
        shortfall = max(0, horizon_need - (sim_stock + a["incoming_supply"]))
        if shortfall > 0:
            sim_deficit_units += shortfall
            facility_impacts[fid]["projected_deficit_units"] += shortfall

        safety_need = math.ceil((sim_lead + a["safety_stock_days"]) * sim_daily)
        emergency_gap = max(0, safety_need - (sim_stock + a["incoming_supply"]))
        if sim_risk in ("critical", "high"):
            sim_emergency_cost += emergency_gap * a["unit_cost"]

        sim_total_stock += sim_stock
        sim_total_daily_demand += sim_daily
        facility_impacts[fid]["simulated_avg_dos"].append(min(60.0, sim_dos))

        if base_risk != sim_risk or sim_risk in ("critical", "high"):
            item_impacts.append(
                {
                    "facility_name": a["facility_name"],
                    "medicine_name": a["medicine_name"],
                    "unit_of_measure": a["unit_of_measure"],
                    "baseline_dos": a["days_of_supply"],
                    "simulated_dos": sim_dos,
                    "baseline_risk": base_risk,
                    "simulated_risk": sim_risk,
                    "horizon_shortfall_units": shortfall,
                }
            )

    # Trajectory series comparing Baseline vs Simulated network aggregate stock
    trajectory: list[dict[str, Any]] = []
    base_running = float(baseline_total_stock)
    sim_running = float(sim_total_stock)
    for t in range(0, horizon_days + 1):
        trajectory.append(
            {
                "day": f"D+{t}",
                "date": (ref_date + timedelta(days=t)).isoformat(),
                "baseline_network_stock": int(round(max(0.0, base_running))),
                "simulated_network_stock": int(round(max(0.0, sim_running))),
            }
        )
        base_running = max(0.0, base_running - baseline_total_daily_demand)
        sim_running = max(0.0, sim_running - sim_total_daily_demand)

    # Approximate expiry waste impact under demand shift
    baseline_expiry_waste = sum(
        item["value_at_risk"]
        for item in expiry_data["items"]
        if (category is None or item["category"] == category)
        and (medicine_id is None or item["medicine_id"] == medicine_id)
    )
    sim_expiry_waste = round(
        baseline_expiry_waste / max(0.5, demand_multiplier)
        if demand_multiplier >= 1.0
        else baseline_expiry_waste * (1.0 + (1.0 - demand_multiplier) * 0.8),
        2,
    )

    facility_rows = []
    for row in facility_impacts.values():
        b_dos = row.pop("baseline_avg_dos")
        s_dos = row.pop("simulated_avg_dos")
        row["baseline_avg_dos"] = round(sum(b_dos) / len(b_dos), 1) if b_dos else 0.0
        row["simulated_avg_dos"] = round(sum(s_dos) / len(s_dos), 1) if s_dos else 0.0
        facility_rows.append(row)

    item_impacts.sort(key=lambda x: (x["simulated_dos"], -x["horizon_shortfall_units"]))

    return {
        "parameters": {
            "demand_multiplier": demand_multiplier,
            "lead_time_delta_days": lead_time_delta_days,
            "disrupted_facility_id": disrupted_facility_id,
            "stock_reduction_pct": stock_reduction_pct,
            "category": category,
            "medicine_id": medicine_id,
            "horizon_days": horizon_days,
            "enable_redistribution": enable_redistribution,
        },
        "baseline": {
            "critical_stockouts": baseline_critical,
            "high_stockouts": baseline_high,
            "total_usable_stock": baseline_total_stock,
            "daily_network_demand": round(baseline_total_daily_demand, 1),
            "expiry_waste_value": round(baseline_expiry_waste, 2),
            "emergency_procurement_cost": round(baseline_emergency_cost, 2),
        },
        "simulated": {
            "critical_stockouts": sim_critical,
            "high_stockouts": sim_high,
            "total_usable_stock": sim_total_stock,
            "daily_network_demand": round(sim_total_daily_demand, 1),
            "expiry_waste_value": sim_expiry_waste,
            "emergency_procurement_cost": round(sim_emergency_cost, 2),
            "projected_horizon_deficit_units": sim_deficit_units,
        },
        "trajectory": trajectory,
        "facility_impacts": facility_rows,
        "top_impacted_items": item_impacts[:20],
    }
