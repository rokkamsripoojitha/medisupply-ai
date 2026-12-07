"""Demand forecasting and predictive stockout intelligence engine."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
import math
import statistics
from typing import Any
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    ConsumptionLog,
    Facility,
    FacilityMedicinePolicy,
    InventoryBatch,
    Medicine,
    ProcurementOrder,
    TransferOrder,
)
from app.services.explainability import build_explanation, compute_confidence

Z_SCORES = {
    "critical": 2.05,
    "high": 1.65,
    "standard": 1.28,
}

RISK_ORDER = {"critical": 0, "high": 1, "moderate": 2, "healthy": 3}


@dataclass
class DemandStats:
    """Computed demand forecasting parameters from historical logs."""

    history_days: int
    mean_daily: float
    wma_daily: float
    trend_per_day: float
    sigma_d: float
    cv: float
    forecast_daily: float
    recent_7d_avg: float
    prior_23d_avg: float


def compute_demand_stats(
    daily_series: list[int],
    fallback_daily: float,
) -> DemandStats:
    """Compute weighted moving average, OLS trend slope, and demand volatility."""
    n = len(daily_series)
    if n == 0:
        base = max(0.2, fallback_daily)
        return DemandStats(
            history_days=0,
            mean_daily=round(base, 2),
            wma_daily=round(base, 2),
            trend_per_day=0.0,
            sigma_d=round(base * 0.15, 2),
            cv=0.15,
            forecast_daily=round(base, 2),
            recent_7d_avg=round(base, 2),
            prior_23d_avg=round(base, 2),
        )

    mean_daily = sum(daily_series) / n

    # Recency-weighted moving average (last 7d: 50%, days 8-14: 30%, older: 20%)
    recent_7 = daily_series[-7:]
    mid_7 = daily_series[-14:-7] if n > 7 else recent_7
    older = daily_series[:-14] if n > 14 else (mid_7 if n > 7 else recent_7)

    avg_r7 = sum(recent_7) / len(recent_7)
    avg_m7 = sum(mid_7) / len(mid_7)
    avg_old = sum(older) / len(older)
    wma_daily = 0.50 * avg_r7 + 0.30 * avg_m7 + 0.20 * avg_old

    # Ordinary least-squares linear trend slope
    if n >= 3:
        x_mean = (n - 1) / 2.0
        num = sum((i - x_mean) * (y - mean_daily) for i, y in enumerate(daily_series))
        den = sum((i - x_mean) ** 2 for i in range(n))
        trend_per_day = num / den if den > 0 else 0.0
    else:
        trend_per_day = 0.0

    # Clamp extreme slopes to +/- 10% of WMA per week for stability
    max_slope = max(0.05, (wma_daily * 0.10) / 7.0)
    clamped_slope = max(-max_slope, min(max_slope, trend_per_day))

    forecast_daily = max(0.2, wma_daily + clamped_slope * 3.5)

    sigma_d = statistics.stdev(daily_series) if n >= 2 else max(0.2, mean_daily * 0.15)
    cv = (sigma_d / mean_daily) if mean_daily > 0 else 0.2

    prior_slice = daily_series[:-7] if n > 7 else daily_series
    prior_avg = sum(prior_slice) / len(prior_slice)

    return DemandStats(
        history_days=n,
        mean_daily=round(mean_daily, 2),
        wma_daily=round(wma_daily, 2),
        trend_per_day=round(clamped_slope, 4),
        sigma_d=round(sigma_d, 2),
        cv=round(cv, 3),
        forecast_daily=round(forecast_daily, 2),
        recent_7d_avg=round(avg_r7, 2),
        prior_23d_avg=round(prior_avg, 2),
    )


def classify_stockout_risk(
    *,
    usable_stock: int,
    days_of_supply: float,
    lead_time_days: int,
    safety_stock_days: int,
) -> str:
    """Classify stockout risk tier using transparent lead-time and safety thresholds."""
    if usable_stock <= 0 or days_of_supply < lead_time_days:
        return "critical"
    if days_of_supply < lead_time_days + safety_stock_days:
        return "high"
    if days_of_supply < lead_time_days + safety_stock_days + 7:
        return "moderate"
    return "healthy"


def compute_stockout_assessments(
    db: Session,
    *,
    facility_id: int | None = None,
    medicine_id: int | None = None,
    risk_level: str | None = None,
    today: date | None = None,
) -> list[dict[str, Any]]:
    """Compute stockout predictions and XAI explanations for active facility-medicine pairs."""
    ref_date = today or date.today()

    facilities = {f.id: f for f in db.scalars(select(Facility))}
    medicines = {m.id: m for m in db.scalars(select(Medicine))}

    policy_stmt = select(FacilityMedicinePolicy)
    if facility_id is not None:
        policy_stmt = policy_stmt.where(FacilityMedicinePolicy.facility_id == facility_id)
    if medicine_id is not None:
        policy_stmt = policy_stmt.where(FacilityMedicinePolicy.medicine_id == medicine_id)
    policies = list(db.scalars(policy_stmt))

    # Load active non-expired batches
    batch_rows = list(
        db.scalars(
            select(InventoryBatch).where(
                InventoryBatch.status == "active",
                InventoryBatch.expiry_date > ref_date,
                InventoryBatch.quantity > 0,
            )
        )
    )
    batches_by_key: dict[tuple[int, int], list[InventoryBatch]] = defaultdict(list)
    for b in batch_rows:
        batches_by_key[(b.facility_id, b.medicine_id)].append(b)

    # Load 30-day consumption logs
    window_start = ref_date - timedelta(days=30)
    log_rows = list(
        db.scalars(
            select(ConsumptionLog)
            .where(ConsumptionLog.log_date >= window_start)
            .order_by(ConsumptionLog.log_date.asc())
        )
    )
    logs_by_key: dict[tuple[int, int], list[int]] = defaultdict(list)
    for log in log_rows:
        logs_by_key[(log.facility_id, log.medicine_id)].append(log.units_consumed)

    # Load incoming pipeline (approved/in_transit transfers + ordered POs)
    inbound_transfers: dict[tuple[int, int], int] = defaultdict(int)
    for tr in db.scalars(
        select(TransferOrder).where(TransferOrder.status.in_(["approved", "in_transit"]))
    ):
        inbound_transfers[(tr.target_facility_id, tr.medicine_id)] += tr.quantity

    inbound_pos: dict[tuple[int, int], int] = defaultdict(int)
    for po in db.scalars(
        select(ProcurementOrder).where(ProcurementOrder.status == "ordered")
    ):
        inbound_pos[(po.facility_id, po.medicine_id)] += po.quantity

    results: list[dict[str, Any]] = []
    for policy in policies:
        fac = facilities[policy.facility_id]
        med = medicines[policy.medicine_id]
        if med.is_archived:
            continue
        key = (fac.id, med.id)

        active_batches = batches_by_key.get(key, [])
        total_on_hand = sum(b.quantity for b in active_batches)
        reserved_stock = sum(b.reserved_quantity for b in active_batches)
        usable_stock = sum(max(0, b.quantity - b.reserved_quantity) for b in active_batches)

        in_transfers = inbound_transfers.get(key, 0)
        in_pos = inbound_pos.get(key, 0)
        incoming_supply = in_transfers + in_pos

        stats = compute_demand_stats(
            logs_by_key.get(key, []),
            policy.baseline_daily_demand,
        )
        z = Z_SCORES.get(med.criticality, 1.65)
        stat_safety = z * stats.sigma_d * math.sqrt(max(1, policy.lead_time_days))
        policy_safety = policy.safety_stock_days * stats.forecast_daily
        safety_stock_units = int(math.ceil(max(stat_safety, policy_safety)))
        reorder_point_units = int(
            math.ceil(policy.lead_time_days * stats.forecast_daily + safety_stock_units)
        )

        dos = round(usable_stock / stats.forecast_daily, 1) if stats.forecast_daily > 0 else 999.0
        effective_dos = (
            round((usable_stock + incoming_supply) / stats.forecast_daily, 1)
            if stats.forecast_daily > 0
            else 999.0
        )

        tier = classify_stockout_risk(
            usable_stock=usable_stock,
            days_of_supply=dos,
            lead_time_days=policy.lead_time_days,
            safety_stock_days=policy.safety_stock_days,
        )

        if risk_level and tier != risk_level:
            continue

        predicted_stockout_date = (
            (ref_date + timedelta(days=int(math.floor(dos)))).isoformat()
            if dos < 180
            else None
        )

        trend_pct = (
            round(((stats.recent_7d_avg - stats.prior_23d_avg) / stats.prior_23d_avg) * 100, 1)
            if stats.prior_23d_avg > 0
            else 0.0
        )
        confidence = compute_confidence(
            history_days=stats.history_days,
            cv=stats.cv,
            has_active_batches=len(active_batches) > 0,
        )

        drivers = [
            {
                "factor": "Usable Stock Coverage",
                "value": f"{usable_stock:,} {med.unit_of_measure} ({dos:.1f} days)",
                "weight_pct": 40,
                "impact": "negative" if dos < policy.lead_time_days + policy.safety_stock_days else "positive",
                "detail": (
                    f"Available unreserved stock covers {dos:.1f} days vs. "
                    f"{policy.lead_time_days}-day supplier lead time."
                ),
            },
            {
                "factor": "Recent Demand Velocity",
                "value": f"{stats.forecast_daily:.1f}/day ({trend_pct:+.1f}% vs prior avg)",
                "weight_pct": 30,
                "impact": "negative" if trend_pct > 8 else "neutral",
                "detail": (
                    f"7-day average is {stats.recent_7d_avg:.1f}/day with OLS trend "
                    f"{stats.trend_per_day:+.3f}/day."
                ),
            },
            {
                "factor": "Clinical Safety Buffer",
                "value": f"{safety_stock_units:,} {med.unit_of_measure} (z={z:.2f})",
                "weight_pct": 20,
                "impact": "negative" if usable_stock < safety_stock_units else "positive",
                "detail": (
                    f"{med.criticality.capitalize()} tier requires {policy.safety_stock_days}d "
                    f"policy buffer or statistical demand variance cushion (sigma={stats.sigma_d:.1f})."
                ),
            },
            {
                "factor": "Incoming Pipeline",
                "value": f"+{incoming_supply:,} {med.unit_of_measure}",
                "weight_pct": 10,
                "impact": "positive" if incoming_supply > 0 else "neutral",
                "detail": (
                    f"{in_transfers:,} units in active transfers and {in_pos:,} units on open POs."
                ),
            },
        ]

        summary = (
            f"{fac.name} holds {usable_stock:,} usable {med.unit_of_measure} of {med.name}, "
            f"covering {dos:.1f} days at {stats.forecast_daily:.1f}/day."
        )
        if tier == "critical":
            summary += f" Critical stockout projected before the {policy.lead_time_days}-day supplier lead time."
        elif tier == "high":
            summary += " Stock has breached the safety buffer and requires replenishment."

        counterfactual = (
            f"Without replenishment, stock reaches zero around {predicted_stockout_date or 'horizon end'}; "
            f"restoring to reorder point ({reorder_point_units:,} units) secures {policy.lead_time_days + policy.safety_stock_days}+ days of buffer."
        )

        explanation = build_explanation(
            summary=summary,
            confidence_score=confidence,
            drivers=drivers,
            calculations={
                "usable_stock": usable_stock,
                "reserved_stock": reserved_stock,
                "incoming_transfers": in_transfers,
                "incoming_pos": in_pos,
                "wma_daily_demand": stats.wma_daily,
                "forecast_daily_demand": stats.forecast_daily,
                "demand_std_dev": stats.sigma_d,
                "lead_time_days": policy.lead_time_days,
                "safety_stock_units": safety_stock_units,
                "reorder_point_units": reorder_point_units,
                "days_of_supply": dos,
                "effective_days_of_supply": effective_dos,
            },
            counterfactual=counterfactual,
        )

        results.append(
            {
                "facility_id": fac.id,
                "facility_code": fac.code,
                "facility_name": fac.name,
                "facility_type": fac.facility_type,
                "cold_chain_capable": fac.cold_chain_capable,
                "medicine_id": med.id,
                "medicine_sku": med.sku,
                "medicine_name": med.name,
                "category": med.category,
                "unit_of_measure": med.unit_of_measure,
                "unit_cost": med.unit_cost,
                "criticality": med.criticality,
                "requires_cold_chain": med.requires_cold_chain,
                "usable_stock": usable_stock,
                "total_on_hand": total_on_hand,
                "reserved_stock": reserved_stock,
                "incoming_supply": incoming_supply,
                "forecast_daily_demand": stats.forecast_daily,
                "trend_pct": trend_pct,
                "lead_time_days": policy.lead_time_days,
                "safety_stock_days": policy.safety_stock_days,
                "safety_stock_units": safety_stock_units,
                "reorder_point_units": reorder_point_units,
                "days_of_supply": dos,
                "effective_days_of_supply": effective_dos,
                "predicted_stockout_date": predicted_stockout_date,
                "risk_level": tier,
                "explanation": explanation,
            }
        )

    results.sort(key=lambda r: (RISK_ORDER[r["risk_level"]], r["days_of_supply"], -r["unit_cost"]))
    return results


def compute_forecast_trajectory(
    db: Session,
    *,
    facility_id: int,
    medicine_id: int,
    horizon_days: int = 30,
    today: date | None = None,
) -> dict[str, Any] | None:
    """Build historical consumption + forward stock trajectory with uncertainty band."""
    assessments = compute_stockout_assessments(
        db, facility_id=facility_id, medicine_id=medicine_id, today=today
    )
    if not assessments:
        return None
    item = assessments[0]
    ref_date = today or date.today()

    window_start = ref_date - timedelta(days=30)
    logs = list(
        db.scalars(
            select(ConsumptionLog)
            .where(
                ConsumptionLog.facility_id == facility_id,
                ConsumptionLog.medicine_id == medicine_id,
                ConsumptionLog.log_date >= window_start,
            )
            .order_by(ConsumptionLog.log_date.asc())
        )
    )

    historical = [
        {
            "date": log.log_date.isoformat(),
            "units_consumed": log.units_consumed,
        }
        for log in logs
    ]

    # Map scheduled incoming arrivals by expected date
    arrivals_by_day: dict[int, int] = defaultdict(int)
    for po in db.scalars(
        select(ProcurementOrder).where(
            ProcurementOrder.facility_id == facility_id,
            ProcurementOrder.medicine_id == medicine_id,
            ProcurementOrder.status == "ordered",
        )
    ):
        day_offset = max(1, (po.expected_delivery_date - ref_date).days)
        if day_offset <= horizon_days:
            arrivals_by_day[day_offset] += po.quantity

    for tr in db.scalars(
        select(TransferOrder).where(
            TransferOrder.target_facility_id == facility_id,
            TransferOrder.medicine_id == medicine_id,
            TransferOrder.status.in_(["approved", "in_transit"]),
        )
    ):
        arrivals_by_day[1] += tr.quantity

    daily_demand = item["forecast_daily_demand"]
    sigma_d = item["explanation"]["calculations"]["demand_std_dev"]
    usable = float(item["usable_stock"])
    safety_line = item["safety_stock_units"]
    reorder_line = item["reorder_point_units"]

    projection: list[dict[str, Any]] = []
    running_stock = usable
    for t in range(0, horizon_days + 1):
        if t > 0:
            running_stock = max(0.0, running_stock + arrivals_by_day.get(t, 0) - daily_demand)
        uncertainty = 1.645 * sigma_d * math.sqrt(t) if t > 0 else 0.0
        projection.append(
            {
                "day_offset": t,
                "date": (ref_date + timedelta(days=t)).isoformat(),
                "projected_stock": round(running_stock, 1),
                "upper_band": round(running_stock + uncertainty, 1),
                "lower_band": round(max(0.0, running_stock - uncertainty), 1),
                "safety_stock": safety_line,
                "reorder_point": reorder_line,
                "incoming_units": arrivals_by_day.get(t, 0),
            }
        )

    return {
        "assessment": item,
        "historical_consumption": historical,
        "projection": projection,
    }
