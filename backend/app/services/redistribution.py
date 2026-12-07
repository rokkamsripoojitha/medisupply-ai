"""Smart inter-facility medicine redistribution optimization and preview engine."""

from collections import defaultdict
from datetime import date
import math
from typing import Any
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import DismissedRecommendation, Facility, InventoryBatch, Medicine
from app.services.explainability import build_explanation
from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import compute_stockout_assessments
from app.services.ledger import DomainValidationError, NotFoundError, record_audit


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance between two coordinates in kilometers."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def compute_redistribution_recommendations(
    db: Session,
    *,
    medicine_id: int | None = None,
    facility_id: int | None = None,
    include_dismissed: bool = False,
    today: date | None = None,
    precomputed_assessments: list[dict[str, Any]] | None = None,
    precomputed_expiry: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Match surplus/expiring batches to deficit facilities respecting clinical & safety constraints."""
    ref_date = today or date.today()
    facilities = {f.id: f for f in db.scalars(select(Facility))}
    medicines = {m.id: m for m in db.scalars(select(Medicine))}

    dismissed_keys = (
        set()
        if include_dismissed
        else set(db.scalars(select(DismissedRecommendation.recommendation_key)))
    )

    assessments = (
        precomputed_assessments
        if precomputed_assessments is not None
        else compute_stockout_assessments(db, today=ref_date)
    )
    assess_map: dict[tuple[int, int], dict[str, Any]] = {
        (a["facility_id"], a["medicine_id"]): a for a in assessments
    }

    expiry_report = (
        precomputed_expiry
        if precomputed_expiry is not None
        else compute_expiry_intelligence(
            db, max_days=3650, today=ref_date, precomputed_assessments=assessments
        )
    )
    waste_by_batch: dict[int, int] = {
        item["batch_id"]: item["projected_waste_units"] for item in expiry_report["items"]
    }

    active_batches = list(
        db.scalars(
            select(InventoryBatch)
            .where(
                InventoryBatch.status == "active",
                InventoryBatch.expiry_date > ref_date,
                InventoryBatch.quantity > InventoryBatch.reserved_quantity,
            )
            .order_by(InventoryBatch.expiry_date.asc(), InventoryBatch.id.asc())
        )
    )

    batch_unreserved: dict[int, int] = {
        b.id: (b.quantity - b.reserved_quantity) for b in active_batches
    }
    source_surplus_pool: dict[tuple[int, int], int] = {}
    target_need_pool: dict[tuple[int, int], int] = {}

    for key, a in assess_map.items():
        daily = a["forecast_daily_demand"]
        safety_buffer = math.ceil((a["lead_time_days"] + a["safety_stock_days"]) * daily)
        source_surplus_pool[key] = max(0, a["usable_stock"] - safety_buffer)

        target_coverage = math.ceil((a["lead_time_days"] + a["safety_stock_days"] + 14) * daily)
        projected_position = a["usable_stock"] + a["incoming_supply"]
        if projected_position < target_coverage and a["risk_level"] in ("critical", "high", "moderate"):
            target_need_pool[key] = max(0, target_coverage - projected_position)
        else:
            target_need_pool[key] = 0

    candidates: list[dict[str, Any]] = []
    batches_by_med: dict[int, list[InventoryBatch]] = defaultdict(list)
    for b in active_batches:
        batches_by_med[b.medicine_id].append(b)

    urgency_weight = {"critical": 1.0, "high": 0.72, "moderate": 0.42, "healthy": 0.1}

    scored_pairs: list[tuple[float, InventoryBatch, dict[str, Any]]] = []
    for med_id, med_batches in batches_by_med.items():
        if medicine_id is not None and med_id != medicine_id:
            continue
        med = medicines[med_id]
        if med.is_archived:
            continue

        targets = [
            a
            for (f_id, m_id), a in assess_map.items()
            if m_id == med_id and target_need_pool[(f_id, m_id)] > 0
        ]
        if not targets:
            continue

        for batch in med_batches:
            src_key = (batch.facility_id, med_id)
            src_assess = assess_map.get(src_key)
            if not src_assess or source_surplus_pool.get(src_key, 0) <= 0:
                continue

            src_fac = facilities[batch.facility_id]
            days_left = (batch.expiry_date - ref_date).days
            batch_waste = waste_by_batch.get(batch.id, 0)

            for tgt_assess in targets:
                if tgt_assess["facility_id"] == batch.facility_id:
                    continue
                if facility_id is not None and (
                    batch.facility_id != facility_id and tgt_assess["facility_id"] != facility_id
                ):
                    continue

                rec_key = f"REC-{batch.id}-{tgt_assess['facility_id']}"
                if rec_key in dismissed_keys:
                    continue

                tgt_fac = facilities[tgt_assess["facility_id"]]
                if med.requires_cold_chain and not tgt_fac.cold_chain_capable:
                    continue

                dist_km = haversine_km(
                    src_fac.latitude, src_fac.longitude, tgt_fac.latitude, tgt_fac.longitude
                )
                transit_days = 1 if dist_km < 120 else 2
                if days_left < med.min_transfer_shelf_life_days + transit_days:
                    continue

                is_rescue = batch_waste > 0
                if not is_rescue and src_assess["days_of_supply"] < (
                    src_assess["lead_time_days"] + src_assess["safety_stock_days"] + 10
                ):
                    continue

                absorbable = int(
                    math.floor(max(0, days_left - transit_days) * tgt_assess["forecast_daily_demand"])
                )
                if absorbable <= 0:
                    continue

                u_score = urgency_weight[tgt_assess["risk_level"]]
                rescue_bonus = 0.35 if is_rescue else 0.0
                prox_score = max(0.0, 1.0 - (dist_km / 300.0)) * 0.25
                priority_score = u_score * 0.55 + rescue_bonus + prox_score
                scored_pairs.append((priority_score, batch, tgt_assess))

    scored_pairs.sort(key=lambda x: x[0], reverse=True)

    seen_pairs: set[tuple[int, int]] = set()
    for priority_score, batch, tgt_assess in scored_pairs:
        src_id = batch.facility_id
        tgt_id = tgt_assess["facility_id"]
        med_id = batch.medicine_id
        if (batch.id, tgt_id) in seen_pairs:
            continue

        src_key = (src_id, med_id)
        tgt_key = (tgt_id, med_id)

        avail_batch = batch_unreserved.get(batch.id, 0)
        avail_surplus = source_surplus_pool.get(src_key, 0)
        needed = target_need_pool.get(tgt_key, 0)
        if avail_batch <= 0 or avail_surplus <= 0 or needed <= 0:
            continue

        src_fac = facilities[src_id]
        tgt_fac = facilities[tgt_id]
        med = medicines[med_id]
        src_assess = assess_map[src_key]

        dist_km = haversine_km(
            src_fac.latitude, src_fac.longitude, tgt_fac.latitude, tgt_fac.longitude
        )
        transit_days = 1 if dist_km < 120 else 2
        days_left = (batch.expiry_date - ref_date).days
        absorbable = int(
            math.floor(max(0, days_left - transit_days) * tgt_assess["forecast_daily_demand"])
        )

        qty = min(avail_batch, avail_surplus, needed, absorbable)
        if qty <= 0:
            continue

        base_fee = 45.0 if med.requires_cold_chain else 25.0
        transport_cost = round(base_fee + dist_km * 0.65, 2)
        value_saved = round(qty * med.unit_cost, 2)
        net_benefit = round(value_saved - transport_cost, 2)

        is_emergency_override = (
            tgt_assess["risk_level"] == "critical" and med.criticality == "critical"
        )
        if net_benefit <= 0 and not is_emergency_override:
            continue

        seen_pairs.add((batch.id, tgt_id))
        batch_unreserved[batch.id] -= qty
        source_surplus_pool[src_key] -= qty
        target_need_pool[tgt_key] -= qty

        src_safety_units = src_assess["safety_stock_units"]
        src_usable_after = src_assess["usable_stock"] - qty
        src_dos_after = round(
            max(0.0, src_usable_after / src_assess["forecast_daily_demand"]), 1
        )
        tgt_dos_after = round(
            (tgt_assess["usable_stock"] + tgt_assess["incoming_supply"] + qty)
            / tgt_assess["forecast_daily_demand"],
            1,
        )

        batch_waste = waste_by_batch.get(batch.id, 0)
        rescued_units = min(qty, batch_waste)

        drivers = [
            {
                "factor": "Shortage at Destination Hospital",
                "value": f"{tgt_assess['risk_level'].upper()} ({tgt_assess['days_of_supply']:.1f}d left)",
                "weight_pct": 40,
                "impact": "positive",
                "detail": (
                    f"{tgt_fac.name} has {tgt_assess['usable_stock']:,} usable {med.unit_of_measure} "
                    f"against {tgt_assess['forecast_daily_demand']:.1f}/day usage."
                ),
            },
            {
                "factor": "Source Safety & Expiry Rescue",
                "value": (
                    f"Rescues {rescued_units:,} expiring units"
                    if rescued_units > 0
                    else f"Source retains {src_dos_after:.1f}d coverage"
                ),
                "weight_pct": 30,
                "impact": "positive",
                "detail": (
                    f"Source {src_fac.name} retains {src_usable_after:,} units ({src_dos_after:.1f}d), "
                    f"safely above its {src_safety_units:,}-unit safety floor."
                ),
            },
            {
                "factor": "Transport & Cold-Chain Check",
                "value": f"{dist_km:.1f} km / {transit_days}d transit (${transport_cost:.2f})",
                "weight_pct": 20,
                "impact": "positive",
                "detail": (
                    f"Cold-chain verified: {'Yes (2-8C)' if med.requires_cold_chain else 'Ambient validated'}. "
                    f"Lot expires in {days_left} days; destination consumes within shelf life."
                ),
            },
            {
                "factor": "Net Economic Value",
                "value": f"+${net_benefit:,.2f} net savings",
                "weight_pct": 10,
                "impact": "positive" if net_benefit > 0 else "neutral",
                "detail": f"Medicine value ${value_saved:,.2f} minus ${transport_cost:.2f} transport cost.",
            },
        ]

        explanation = build_explanation(
            summary=(
                f"Move {qty:,} {med.unit_of_measure} of {med.name} (Lot {batch.lot_number}) "
                f"from {src_fac.name} to {tgt_fac.name}, raising target coverage from "
                f"{tgt_assess['days_of_supply']:.1f}d to {tgt_dos_after:.1f}d."
            ),
            confidence_score=93 if rescued_units > 0 else 87,
            drivers=drivers,
            calculations={
                "source_usable_before": src_assess["usable_stock"],
                "source_usable_after": src_usable_after,
                "source_safety_stock_units": src_safety_units,
                "source_dos_after": src_dos_after,
                "target_usable_before": tgt_assess["usable_stock"],
                "target_dos_after": tgt_dos_after,
                "batch_days_to_expiry": days_left,
                "rescued_expiring_units": rescued_units,
                "distance_km": round(dist_km, 1),
                "transit_days": transit_days,
                "transport_cost": transport_cost,
                "value_saved": value_saved,
                "net_benefit": net_benefit,
            },
            counterfactual=(
                f"Without transfer: {tgt_fac.name} faces stockout around {tgt_assess['predicted_stockout_date'] or 'near term'}"
                + (
                    f" and {rescued_units:,} units risk expiring at {src_fac.name}."
                    if rescued_units > 0
                    else "."
                )
            ),
        )

        candidates.append(
            {
                "recommendation_id": f"REC-{batch.id}-{tgt_id}",
                "source_facility_id": src_id,
                "source_facility_name": src_fac.name,
                "target_facility_id": tgt_id,
                "target_facility_name": tgt_fac.name,
                "medicine_id": med_id,
                "medicine_sku": med.sku,
                "medicine_name": med.name,
                "unit_of_measure": med.unit_of_measure,
                "requires_cold_chain": med.requires_cold_chain,
                "source_batch_id": batch.id,
                "lot_number": batch.lot_number,
                "batch_expiry_date": batch.expiry_date.isoformat(),
                "days_to_expiry": days_left,
                "recommended_quantity": qty,
                "max_transferable_quantity": min(
                    batch.quantity - batch.reserved_quantity,
                    max(0, src_assess["usable_stock"] - src_safety_units),
                ),
                "source_usable_before": src_assess["usable_stock"],
                "source_safety_stock_units": src_safety_units,
                "target_usable_before": tgt_assess["usable_stock"],
                "target_demand_daily": tgt_assess["forecast_daily_demand"],
                "rescued_expiring_units": rescued_units,
                "target_risk_level": tgt_assess["risk_level"],
                "target_dos_before": tgt_assess["days_of_supply"],
                "target_dos_after": tgt_dos_after,
                "source_dos_after": src_dos_after,
                "distance_km": round(dist_km, 1),
                "transit_days": transit_days,
                "estimated_transport_cost": transport_cost,
                "estimated_value_saved": value_saved,
                "net_benefit": net_benefit,
                "priority_score": round(priority_score * 100, 1),
                "explanation": explanation,
            }
        )

    candidates.sort(key=lambda c: (-c["priority_score"], -c["net_benefit"]))
    return candidates


def preview_redistribution_impact(
    db: Session,
    *,
    source_batch_id: int,
    target_facility_id: int,
    quantity: int,
) -> dict[str, Any]:
    """Preview exact impact and constraint validation of a proposed transfer before execution."""
    if quantity <= 0:
        raise DomainValidationError("Transfer quantity must be greater than zero.")

    batch = db.get(InventoryBatch, source_batch_id)
    if not batch:
        raise NotFoundError(f"Source batch {source_batch_id} not found.")

    src_fac = db.get(Facility, batch.facility_id)
    tgt_fac = db.get(Facility, target_facility_id)
    med = db.get(Medicine, batch.medicine_id)
    if not src_fac or not tgt_fac or not med:
        raise NotFoundError("Facility or medicine not found.")

    today = date.today()
    days_left = (batch.expiry_date - today).days
    dist_km = haversine_km(
        src_fac.latitude, src_fac.longitude, tgt_fac.latitude, tgt_fac.longitude
    )
    transit_days = 1 if dist_km < 120 else 2

    assessments = {
        (a["facility_id"], a["medicine_id"]): a
        for a in compute_stockout_assessments(db, medicine_id=batch.medicine_id, today=today)
    }
    src_a = assessments.get((src_fac.id, med.id))
    tgt_a = assessments.get((tgt_fac.id, med.id))

    src_before = src_a["usable_stock"] if src_a else (batch.quantity - batch.reserved_quantity)
    src_safety = src_a["safety_stock_units"] if src_a else 0
    src_daily = src_a["forecast_daily_demand"] if src_a else 1.0
    src_after = src_before - quantity

    tgt_before = tgt_a["usable_stock"] if tgt_a else 0
    tgt_daily = tgt_a["forecast_daily_demand"] if tgt_a else 1.0
    tgt_after = tgt_before + quantity

    violations: list[str] = []
    if src_fac.id == tgt_fac.id:
        violations.append("Source and target facilities must differ.")
    if batch.status != "active" or days_left <= 0:
        violations.append("Cannot transfer an expired or inactive batch.")
    if quantity > (batch.quantity - batch.reserved_quantity):
        violations.append("Requested quantity exceeds unreserved units in this batch.")
    if med.requires_cold_chain and not tgt_fac.cold_chain_capable:
        violations.append(f"{tgt_fac.name} lacks 2–8°C cold-chain capability.")
    if days_left < med.min_transfer_shelf_life_days + transit_days:
        violations.append(
            f"Remaining shelf life ({days_left}d) is insufficient for {transit_days}d transit + {med.min_transfer_shelf_life_days}d minimum buffer."
        )
    if src_after < src_safety:
        violations.append(
            f"Transfer would reduce {src_fac.name} ({src_after} units) below its {src_safety}-unit safety stock."
        )

    base_fee = 45.0 if med.requires_cold_chain else 25.0
    transport_cost = round(base_fee + dist_km * 0.65, 2)
    value_saved = round(quantity * med.unit_cost, 2)

    return {
        "feasible": len(violations) == 0,
        "violations": violations,
        "source_facility_name": src_fac.name,
        "target_facility_name": tgt_fac.name,
        "medicine_name": med.name,
        "unit_of_measure": med.unit_of_measure,
        "lot_number": batch.lot_number,
        "days_to_expiry": days_left,
        "quantity": quantity,
        "distance_km": round(dist_km, 1),
        "transit_days": transit_days,
        "estimated_transport_cost": transport_cost,
        "estimated_value_saved": value_saved,
        "source_before": src_before,
        "source_after": src_after,
        "source_safety_stock": src_safety,
        "source_dos_before": round(src_before / src_daily, 1),
        "source_dos_after": round(max(0.0, src_after / src_daily), 1),
        "target_before": tgt_before,
        "target_after": tgt_after,
        "target_dos_before": round(tgt_before / tgt_daily, 1),
        "target_dos_after": round(tgt_after / tgt_daily, 1),
    }


def dismiss_recommendation(
    db: Session,
    *,
    recommendation_id: str,
    reason: str,
    actor_username: str,
    actor_role: str,
) -> dict:
    """Persist dismissal of a redistribution recommendation and log audit trail."""
    existing = db.scalar(
        select(DismissedRecommendation).where(
            DismissedRecommendation.recommendation_key == recommendation_id
        )
    )
    if existing is None:
        db.add(
            DismissedRecommendation(
                recommendation_key=recommendation_id,
                reason=reason.strip() or "Dismissed by reviewer",
                dismissed_by=actor_username,
            )
        )
    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="transfer.recommendation_dismissed",
        entity_type="redistribution_recommendation",
        entity_id=recommendation_id,
        facility_id=None,
        summary=f"Dismissed redistribution recommendation {recommendation_id}: {reason}",
    )
    db.commit()
    return {"status": "dismissed", "recommendation_id": recommendation_id}
