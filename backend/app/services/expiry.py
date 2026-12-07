"""Medicine expiry intelligence using FEFO (First-Expired, First-Out) waste modeling."""

from collections import defaultdict
from datetime import date
import math
from typing import Any
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Facility, InventoryBatch, Medicine
from app.services.explainability import build_explanation
from app.services.forecasting import compute_stockout_assessments


def _classify_expiry_bucket(days_to_expiry: int) -> str:
    if days_to_expiry <= 0:
        return "expired"
    if days_to_expiry <= 7:
        return "critical_7d"
    if days_to_expiry <= 30:
        return "warning_30d"
    if days_to_expiry <= 60:
        return "watch_60d"
    return "low_risk"


def compute_expiry_intelligence(
    db: Session,
    *,
    facility_id: int | None = None,
    max_days: int = 365,
    today: date | None = None,
    precomputed_assessments: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Evaluate batch-level expiry risks and projected unconsumed waste via FEFO."""
    ref_date = today or date.today()
    facilities = {f.id: f for f in db.scalars(select(Facility))}
    medicines = {m.id: m for m in db.scalars(select(Medicine))}

    assessments = (
        precomputed_assessments
        if precomputed_assessments is not None
        else compute_stockout_assessments(db, facility_id=facility_id, today=ref_date)
    )
    demand_map: dict[tuple[int, int], float] = {
        (a["facility_id"], a["medicine_id"]): a["forecast_daily_demand"]
        for a in assessments
    }

    batch_stmt = select(InventoryBatch).where(
        InventoryBatch.status.in_(["active", "expired"]),
        InventoryBatch.quantity > 0,
    )
    if facility_id is not None:
        batch_stmt = batch_stmt.where(InventoryBatch.facility_id == facility_id)

    all_batches = list(
        db.scalars(
            batch_stmt.order_by(InventoryBatch.expiry_date.asc(), InventoryBatch.id.asc())
        )
    )

    grouped: dict[tuple[int, int], list[InventoryBatch]] = defaultdict(list)
    for batch in all_batches:
        grouped[(batch.facility_id, batch.medicine_id)].append(batch)

    items: list[dict[str, Any]] = []
    bucket_totals = {
        "expired": {"batches": 0, "units": 0, "waste_units": 0, "value_at_risk": 0.0},
        "critical_7d": {"batches": 0, "units": 0, "waste_units": 0, "value_at_risk": 0.0},
        "warning_30d": {"batches": 0, "units": 0, "waste_units": 0, "value_at_risk": 0.0},
        "watch_60d": {"batches": 0, "units": 0, "waste_units": 0, "value_at_risk": 0.0},
        "low_risk": {"batches": 0, "units": 0, "waste_units": 0, "value_at_risk": 0.0},
    }

    for (fac_id, med_id), batches in grouped.items():
        fac = facilities[fac_id]
        med = medicines[med_id]
        daily_demand = demand_map.get((fac_id, med_id), 1.0)

        cumulative_days_consumed = 0.0
        for batch in batches:
            days_to_expiry = (batch.expiry_date - ref_date).days
            bucket = _classify_expiry_bucket(days_to_expiry)
            unreserved = max(0, batch.quantity - batch.reserved_quantity)

            if days_to_expiry <= 0 or batch.status == "expired":
                projected_consumed = 0
                projected_waste = unreserved
                days_needed = 0.0
            else:
                remaining_window_days = max(0.0, days_to_expiry - cumulative_days_consumed)
                projected_consumed = min(
                    unreserved, int(math.floor(remaining_window_days * daily_demand))
                )
                projected_waste = max(0, unreserved - projected_consumed)
                days_needed = (unreserved / daily_demand) if daily_demand > 0 else 999.0
                cumulative_days_consumed += (
                    (projected_consumed / daily_demand) if daily_demand > 0 else 0.0
                )

            if days_to_expiry > max_days:
                continue

            value_at_risk = round(projected_waste * med.unit_cost, 2)
            total_batch_value = round(unreserved * med.unit_cost, 2)

            bucket_totals[bucket]["batches"] += 1
            bucket_totals[bucket]["units"] += unreserved
            bucket_totals[bucket]["waste_units"] += projected_waste
            bucket_totals[bucket]["value_at_risk"] = round(
                bucket_totals[bucket]["value_at_risk"] + value_at_risk, 2
            )

            can_redistribute = (
                batch.status == "active"
                and days_to_expiry > 0
                and projected_waste > 0
                and days_to_expiry >= med.min_transfer_shelf_life_days
            )

            if days_to_expiry <= 0 or batch.status == "expired":
                recommended_action = (
                    "Expired — quarantine and write off immediately. Never distribute."
                )
                ai_suggestions = [
                    "Remove expired batch from active shelves immediately.",
                    "Record an expiry write-off to keep usable stock accurate.",
                    "Do not transfer or dispense expired units.",
                ]
            elif can_redistribute:
                recommended_action = (
                    "Prioritize FEFO dispensing locally and redistribute surplus to deficit clinics."
                )
                ai_suggestions = [
                    f"Prioritize Lot {batch.lot_number} ahead of newer stock (FEFO).",
                    f"Redistribute up to {projected_waste:,} surplus units before shelf-life cutoff.",
                    "Pause new supplier purchase orders for this facility until surplus clears.",
                ]
            elif projected_waste > 0:
                recommended_action = (
                    "Too close to expiry for transfer — prioritize immediate local use & pause reorders."
                )
                ai_suggestions = [
                    f"Dispense Lot {batch.lot_number} first across all clinical wards.",
                    "Reduce upcoming procurement orders to avoid compounding excess stock.",
                ]
            else:
                recommended_action = (
                    "Expected to be consumed on time — keep prioritizing via FEFO."
                )
                ai_suggestions = [
                    "Normal local demand is projected to clear this batch before expiry.",
                ]

            drivers = [
                {
                    "factor": "Batch Remaining Shelf Life",
                    "value": f"{days_to_expiry} days ({batch.expiry_date.isoformat()})",
                    "weight_pct": 45,
                    "impact": "negative" if days_to_expiry <= 30 else "neutral",
                    "detail": f"Lot {batch.lot_number} expires on {batch.expiry_date.isoformat()}.",
                },
                {
                    "factor": "Realistic Consumption Before Expiry",
                    "value": f"{projected_consumed:,} of {unreserved:,} {med.unit_of_measure}",
                    "weight_pct": 40,
                    "impact": "negative" if projected_waste > 0 else "positive",
                    "detail": (
                        f"At {daily_demand:.1f}/day local demand, {projected_consumed:,} units "
                        f"will be used before expiry, leaving {projected_waste:,} at risk of waste."
                    ),
                },
                {
                    "factor": "Financial Value at Risk",
                    "value": f"${value_at_risk:,.2f}",
                    "weight_pct": 15,
                    "impact": "negative" if value_at_risk > 0 else "positive",
                    "detail": f"Unit cost ${med.unit_cost:.2f} across {projected_waste:,} projected waste units.",
                },
            ]

            explanation = build_explanation(
                summary=(
                    f"Lot {batch.lot_number} at {fac.name} has {unreserved:,} usable units expiring in "
                    f"{days_to_expiry} days; local demand is projected to use {projected_consumed:,} units, "
                    f"leaving {projected_waste:,} units (${value_at_risk:,.2f}) at risk of waste."
                    if days_to_expiry > 0
                    else f"Lot {batch.lot_number} at {fac.name} expired {abs(days_to_expiry)} days ago ({unreserved:,} units)."
                ),
                confidence_score=92 if daily_demand > 0 else 75,
                drivers=drivers,
                calculations={
                    "unreserved_quantity": unreserved,
                    "days_to_expiry": days_to_expiry,
                    "forecast_daily_demand": daily_demand,
                    "estimated_days_to_consume": round(days_needed, 1),
                    "projected_consumed_before_expiry": projected_consumed,
                    "projected_waste_units": projected_waste,
                    "value_at_risk": value_at_risk,
                },
                counterfactual=(
                    f"Redistributing {projected_waste:,} surplus units avoids ${value_at_risk:,.2f} in expiry loss."
                    if can_redistribute
                    else "Routine FEFO dispensing utilizes this lot without waste."
                ),
            )

            items.append(
                {
                    "batch_id": batch.id,
                    "lot_number": batch.lot_number,
                    "facility_id": fac.id,
                    "facility_code": fac.code,
                    "facility_name": fac.name,
                    "medicine_id": med.id,
                    "medicine_sku": med.sku,
                    "medicine_name": med.name,
                    "category": med.category,
                    "unit_of_measure": med.unit_of_measure,
                    "unit_cost": med.unit_cost,
                    "requires_cold_chain": med.requires_cold_chain,
                    "quantity": batch.quantity,
                    "reserved_quantity": batch.reserved_quantity,
                    "unreserved_quantity": unreserved,
                    "expiry_date": batch.expiry_date.isoformat(),
                    "days_to_expiry": days_to_expiry,
                    "bucket": bucket,
                    "status": batch.status,
                    "forecast_daily_demand": daily_demand,
                    "projected_consumed": projected_consumed,
                    "projected_waste_units": projected_waste,
                    "total_batch_value": total_batch_value,
                    "value_at_risk": value_at_risk,
                    "can_redistribute": can_redistribute,
                    "recommended_action": recommended_action,
                    "ai_suggestions": ai_suggestions,
                    "explanation": explanation,
                }
            )

    items.sort(key=lambda x: (x["days_to_expiry"], -x["value_at_risk"]))

    facility_summary: dict[str, dict[str, Any]] = {}
    for item in items:
        if item["days_to_expiry"] > 90:
            continue
        fname = item["facility_name"]
        if fname not in facility_summary:
            facility_summary[fname] = {
                "facility_id": item["facility_id"],
                "facility_name": fname,
                "total_expiring_value": 0.0,
                "projected_waste_value": 0.0,
                "at_risk_batches": 0,
            }
        facility_summary[fname]["total_expiring_value"] = round(
            facility_summary[fname]["total_expiring_value"] + item["total_batch_value"], 2
        )
        facility_summary[fname]["projected_waste_value"] = round(
            facility_summary[fname]["projected_waste_value"] + item["value_at_risk"], 2
        )
        if item["projected_waste_units"] > 0:
            facility_summary[fname]["at_risk_batches"] += 1

    return {
        "buckets": bucket_totals,
        "facility_breakdown": list(facility_summary.values()),
        "items": items,
    }
