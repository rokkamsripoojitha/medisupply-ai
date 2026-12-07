"""Intelligent procurement planning engine (net of stock, pipeline, and redistribution)."""

from collections import defaultdict
from datetime import date, timedelta
import math
from typing import Any
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import FacilityMedicinePolicy, Medicine
from app.services.explainability import build_explanation
from app.services.forecasting import compute_stockout_assessments
from app.services.redistribution import compute_redistribution_recommendations

URGENCY_ORDER = {"emergency": 0, "urgent": 1, "routine": 2}


def compute_procurement_recommendations(
    db: Session,
    *,
    facility_id: int | None = None,
    include_redistribution: bool = True,
    demand_multiplier: float = 1.0,
    lead_time_delta_days: int = 0,
    safety_days_override: int | None = None,
    review_period_days: int | None = None,
    today: date | None = None,
    precomputed_assessments: list[dict[str, Any]] | None = None,
    precomputed_redist: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Recommend supplier purchase orders after accounting for redistribution and custom assumptions."""
    ref_date = today or date.today()
    assessments = (
        precomputed_assessments
        if precomputed_assessments is not None
        else compute_stockout_assessments(db, today=ref_date)
    )
    if not include_redistribution:
        redist_recs = []
    elif precomputed_redist is not None:
        redist_recs = precomputed_redist
    else:
        redist_recs = compute_redistribution_recommendations(
            db, today=ref_date, precomputed_assessments=assessments
        )

    policies = {
        (p.facility_id, p.medicine_id): p
        for p in db.scalars(select(FacilityMedicinePolicy))
    }
    medicines = {m.id: m for m in db.scalars(select(Medicine))}

    inbound_rec: dict[tuple[int, int], int] = defaultdict(int)
    outbound_rec: dict[tuple[int, int], int] = defaultdict(int)
    for rec in redist_recs:
        inbound_rec[(rec["target_facility_id"], rec["medicine_id"])] += rec[
            "recommended_quantity"
        ]
        outbound_rec[(rec["source_facility_id"], rec["medicine_id"])] += rec[
            "recommended_quantity"
        ]

    recommendations: list[dict[str, Any]] = []
    for a in assessments:
        if facility_id is not None and a["facility_id"] != facility_id:
            continue

        key = (a["facility_id"], a["medicine_id"])
        policy = policies[key]
        med = medicines[a["medicine_id"]]
        if med.is_archived:
            continue

        rec_in = inbound_rec.get(key, 0)
        rec_out = outbound_rec.get(key, 0)

        net_position = a["usable_stock"] + a["incoming_supply"] + rec_in - rec_out
        daily = max(0.2, round(a["forecast_daily_demand"] * demand_multiplier, 2))
        eff_lead_time = max(1, policy.lead_time_days + lead_time_delta_days)
        eff_safety_days = (
            safety_days_override
            if safety_days_override is not None
            else policy.safety_stock_days
        )
        eff_review_days = (
            review_period_days
            if review_period_days is not None
            else policy.review_period_days
        )

        eff_safety_units = int(math.ceil(eff_safety_days * daily))
        eff_reorder_point = int(math.ceil((eff_lead_time + eff_safety_days) * daily))
        target_coverage_days = eff_lead_time + eff_safety_days + eff_review_days
        target_stock_units = int(math.ceil(target_coverage_days * daily))

        if net_position > eff_reorder_point:
            continue

        order_qty = int(math.ceil(max(1, target_stock_units - net_position)))
        total_cost = round(order_qty * med.unit_cost, 2)

        effective_dos_with_redist = (
            round(net_position / daily, 1) if daily > 0 else 999.0
        )

        if effective_dos_with_redist < eff_lead_time:
            urgency = "emergency"
        elif net_position < eff_safety_units:
            urgency = "urgent"
        else:
            urgency = "routine"

        expected_delivery = (ref_date + timedelta(days=eff_lead_time)).isoformat()

        drivers = [
            {
                "factor": "Net Stock After Pipeline & Transfers",
                "value": f"{net_position:,} {med.unit_of_measure} ({effective_dos_with_redist:.1f}d)",
                "weight_pct": 45,
                "impact": "negative",
                "detail": (
                    f"Usable ({a['usable_stock']:,}) + Incoming ({a['incoming_supply']:,}) "
                    f"+ Redistribution Offset (+{rec_in:,}) is below reorder point ({eff_reorder_point:,})."
                ),
            },
            {
                "factor": "Order-Up-To Target Level",
                "value": f"{target_stock_units:,} {med.unit_of_measure} ({target_coverage_days}d)",
                "weight_pct": 30,
                "impact": "neutral",
                "detail": (
                    f"Covers {eff_lead_time}d supplier lead time + {eff_safety_days}d safety buffer "
                    f"+ {eff_review_days}d cycle at {daily:.1f}/day."
                ),
            },
            {
                "factor": "Redistribution Cost Avoidance",
                "value": (
                    f"Saved ${rec_in * med.unit_cost:,.2f} via {rec_in:,} transferred units"
                    if rec_in > 0
                    else "No surplus available in network"
                ),
                "weight_pct": 25,
                "impact": "positive" if rec_in > 0 else "neutral",
                "detail": "External purchase orders are netted after inter-facility redistribution.",
            },
        ]

        explanation = build_explanation(
            summary=(
                f"Order {order_qty:,} {med.unit_of_measure} of {med.name} for {a['facility_name']} "
                f"(${total_cost:,.2f}, {urgency.upper()}) to restore {target_coverage_days}-day supply."
            ),
            confidence_score=a["explanation"]["confidence_score"],
            drivers=drivers,
            calculations={
                "usable_stock": a["usable_stock"],
                "incoming_pipeline": a["incoming_supply"],
                "redistribution_offset_units": rec_in,
                "net_position": net_position,
                "forecast_daily_demand": daily,
                "safety_stock_units": eff_safety_units,
                "reorder_point_units": eff_reorder_point,
                "target_stock_units": target_stock_units,
                "recommended_order_quantity": order_qty,
                "estimated_total_cost": total_cost,
                "lead_time_days": eff_lead_time,
            },
            counterfactual=(
                f"Placing PO today schedules delivery by {expected_delivery}; "
                f"waiting risks dropping below the {eff_safety_units:,}-unit safety buffer."
            ),
        )

        recommendations.append(
            {
                "facility_id": a["facility_id"],
                "facility_name": a["facility_name"],
                "medicine_id": a["medicine_id"],
                "medicine_sku": med.sku,
                "medicine_name": med.name,
                "category": med.category,
                "unit_of_measure": med.unit_of_measure,
                "criticality": med.criticality,
                "requires_cold_chain": med.requires_cold_chain,
                "usable_stock": a["usable_stock"],
                "forecast_daily_demand": daily,
                "safety_stock_units": eff_safety_units,
                "incoming_supply": a["incoming_supply"],
                "redistribution_offset": rec_in,
                "net_position": net_position,
                "reorder_point_units": eff_reorder_point,
                "target_stock_units": target_stock_units,
                "recommended_quantity": order_qty,
                "unit_cost": med.unit_cost,
                "estimated_total_cost": total_cost,
                "supplier_name": policy.preferred_supplier,
                "lead_time_days": eff_lead_time,
                "expected_delivery_date": expected_delivery,
                "urgency": urgency,
                "explanation": explanation,
            }
        )

    recommendations.sort(
        key=lambda r: (URGENCY_ORDER[r["urgency"]], -r["estimated_total_cost"])
    )
    return recommendations
