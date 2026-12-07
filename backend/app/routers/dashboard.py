"""Executive network dashboard aggregation endpoints with facility and date-range filters."""

from collections import defaultdict
from datetime import date, timedelta
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    ConsumptionLog,
    Facility,
    InventoryBatch,
    Medicine,
    ProcurementOrder,
    TransferOrder,
)
from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import compute_stockout_assessments
from app.services.procurement import compute_procurement_recommendations
from app.services.redistribution import compute_redistribution_recommendations

router = APIRouter(tags=["Dashboard"])


@router.get("/dashboard/summary")
def get_dashboard_summary(
    facility_id: int | None = Query(default=None, gt=0),
    days: int = Query(default=14, ge=7, le=30),
    db: Session = Depends(get_db),
) -> dict:
    """Aggregate live network (or facility-filtered) KPIs, trends, risk distribution, and actions."""
    today = date.today()
    facilities = list(db.scalars(select(Facility)))
    medicines_list = list(db.scalars(select(Medicine).where(Medicine.is_archived.is_(False))))
    medicines = {m.id: m for m in db.scalars(select(Medicine))}

    batch_stmt = select(InventoryBatch).where(
        InventoryBatch.status == "active",
        InventoryBatch.expiry_date > today,
        InventoryBatch.quantity > 0,
    )
    if facility_id is not None:
        batch_stmt = batch_stmt.where(InventoryBatch.facility_id == facility_id)
    active_batches = list(db.scalars(batch_stmt))

    total_active_units = sum(b.quantity for b in active_batches)
    total_usable_units = sum(max(0, b.quantity - b.reserved_quantity) for b in active_batches)
    total_inventory_value = round(
        sum(b.quantity * medicines[b.medicine_id].unit_cost for b in active_batches), 2
    )

    category_stats: dict[str, dict] = defaultdict(
        lambda: {"category": "", "units": 0, "value": 0.0}
    )
    for b in active_batches:
        med = medicines[b.medicine_id]
        category_stats[med.category]["category"] = med.category
        category_stats[med.category]["units"] += b.quantity
        category_stats[med.category]["value"] = round(
            category_stats[med.category]["value"] + b.quantity * med.unit_cost, 2
        )

    assessments = compute_stockout_assessments(db, facility_id=facility_id, today=today)
    critical_count = sum(1 for a in assessments if a["risk_level"] == "critical")
    high_count = sum(1 for a in assessments if a["risk_level"] == "high")
    moderate_count = sum(1 for a in assessments if a["risk_level"] == "moderate")
    healthy_count = sum(1 for a in assessments if a["risk_level"] == "healthy")

    expiry_report = compute_expiry_intelligence(
        db, facility_id=facility_id, max_days=3650, today=today, precomputed_assessments=assessments
    )
    b_7d = expiry_report["buckets"]["critical_7d"]
    b_30d = expiry_report["buckets"]["warning_30d"]
    expiring_30d_value = round(b_7d["value_at_risk"] + b_30d["value_at_risk"], 2)
    expiring_30d_waste_units = b_7d["waste_units"] + b_30d["waste_units"]
    expired_units = expiry_report["buckets"]["expired"]["units"]

    redist_recs = compute_redistribution_recommendations(
        db,
        facility_id=facility_id,
        today=today,
        precomputed_assessments=assessments if facility_id is None else None,
        precomputed_expiry=expiry_report if facility_id is None else None,
    )
    potential_redist_savings = round(
        sum(max(0.0, r["net_benefit"]) for r in redist_recs), 2
    )
    rescuable_units = sum(r["rescued_expiring_units"] for r in redist_recs)

    proc_recs = compute_procurement_recommendations(
        db,
        facility_id=facility_id,
        today=today,
        precomputed_assessments=assessments if facility_id is None else None,
        precomputed_redist=redist_recs if facility_id is None else None,
    )
    po_stmt = select(func.count()).select_from(ProcurementOrder).where(ProcurementOrder.status == "ordered")
    if facility_id is not None:
        po_stmt = po_stmt.where(ProcurementOrder.facility_id == facility_id)
    pending_po_count = db.scalar(po_stmt) or 0

    tr_stmt = select(func.count()).select_from(TransferOrder).where(
        TransferOrder.status.in_(["pending_approval", "approved", "in_transit"])
    )
    if facility_id is not None:
        tr_stmt = tr_stmt.where(
            (TransferOrder.source_facility_id == facility_id)
            | (TransferOrder.target_facility_id == facility_id)
        )
    active_transfer_count = db.scalar(tr_stmt) or 0

    total_pairs = max(1, len(assessments))
    stockout_penalty = ((critical_count * 2.5 + high_count * 1.2) / total_pairs) * 45.0
    expiry_penalty = min(
        20.0, (expiring_30d_value / max(1.0, total_inventory_value)) * 120.0
    )
    network_health_score = int(
        round(max(15.0, min(99.0, 100.0 - stockout_penalty - expiry_penalty)))
    )

    hist_start = today - timedelta(days=days)
    log_stmt = (
        select(ConsumptionLog)
        .where(ConsumptionLog.log_date >= hist_start)
        .order_by(ConsumptionLog.log_date.asc())
    )
    if facility_id is not None:
        log_stmt = log_stmt.where(ConsumptionLog.facility_id == facility_id)
    logs = list(db.scalars(log_stmt))
    consumed_by_day: dict[date, int] = defaultdict(int)
    for log in logs:
        consumed_by_day[log.log_date] += log.units_consumed

    total_daily_forecast = round(sum(a["forecast_daily_demand"] for a in assessments), 1)
    trend_series = []
    for dt in sorted(consumed_by_day.keys()):
        trend_series.append(
            {
                "date": dt.isoformat(),
                "historical_consumption": consumed_by_day[dt],
                "forecast_consumption": None,
                "projected_network_stock": None,
            }
        )

    running_stock = float(total_usable_units)
    for offset in range(0, days + 1):
        dt = today + timedelta(days=offset)
        trend_series.append(
            {
                "date": dt.isoformat(),
                "historical_consumption": None,
                "forecast_consumption": round(total_daily_forecast),
                "projected_network_stock": int(round(max(0.0, running_stock))),
            }
        )
        running_stock = max(0.0, running_stock - total_daily_forecast)

    # Facility matrix always shows all facilities for network comparison
    all_assessments = (
        assessments if facility_id is None else compute_stockout_assessments(db, today=today)
    )
    fac_risk: dict[int, dict] = {
        f.id: {
            "facility_id": f.id,
            "facility_code": f.code,
            "facility_name": f.name,
            "facility_type": f.facility_type,
            "region": f.region,
            "cold_chain_capable": f.cold_chain_capable,
            "critical_count": 0,
            "high_count": 0,
            "usable_units": 0,
            "avg_dos": 0.0,
            "_dos_list": [],
        }
        for f in facilities
    }
    for a in all_assessments:
        row = fac_risk[a["facility_id"]]
        if a["risk_level"] == "critical":
            row["critical_count"] += 1
        elif a["risk_level"] == "high":
            row["high_count"] += 1
        row["usable_units"] += a["usable_stock"]
        row["_dos_list"].append(min(60.0, a["days_of_supply"]))

    facility_matrix = []
    for row in fac_risk.values():
        dos_vals = row.pop("_dos_list")
        row["avg_dos"] = round(sum(dos_vals) / len(dos_vals), 1) if dos_vals else 0.0
        facility_matrix.append(row)

    # Smart Recommendation Priority ("Today's Recommended Actions")
    recommended_actions: list[dict] = []
    for item in expiry_report["items"]:
        if item["bucket"] == "expired":
            recommended_actions.append(
                {
                    "id": f"act-exp-{item['batch_id']}",
                    "priority_score": 98,
                    "severity": "critical",
                    "action_type": "Quarantine & Write Off Expired Stock",
                    "medicine_name": item["medicine_name"],
                    "facility_name": item["facility_name"],
                    "title": f"Remove expired Lot {item['lot_number']} ({item['medicine_name']})",
                    "why_it_matters": (
                        f"{item['unreserved_quantity']} units at {item['facility_name']} expired "
                        f"{abs(item['days_to_expiry'])}d ago and must be written off for patient safety."
                    ),
                    "route": "/expiry",
                    "cta_label": "Review expiry actions",
                }
            )
            break

    for rec in redist_recs[:2]:
        recommended_actions.append(
            {
                "id": f"act-red-{rec['recommendation_id']}",
                "priority_score": int(min(96, round(rec["priority_score"]))),
                "severity": "critical" if rec["target_risk_level"] == "critical" else "warning",
                "action_type": "Redistribute Surplus Medicine",
                "medicine_name": rec["medicine_name"],
                "facility_name": rec["target_facility_name"],
                "title": (
                    f"Move {rec['recommended_quantity']} {rec['unit_of_measure']} of {rec['medicine_name']} "
                    f"to {rec['target_facility_name']}"
                ),
                "why_it_matters": (
                    f"{rec['target_facility_name']} has only {rec['target_dos_before']:.1f}d left; "
                    f"transferring from {rec['source_facility_name']} raises coverage to {rec['target_dos_after']:.1f}d "
                    f"and saves ${rec['net_benefit']:,.2f}."
                ),
                "route": "/redistribution",
                "cta_label": "Preview transfer",
            }
        )

    for po in proc_recs[:2]:
        recommended_actions.append(
            {
                "id": f"act-po-{po['facility_id']}-{po['medicine_id']}",
                "priority_score": 90 if po["urgency"] == "emergency" else 76,
                "severity": "critical" if po["urgency"] == "emergency" else "warning",
                "action_type": "Place Urgent Purchase Order",
                "medicine_name": po["medicine_name"],
                "facility_name": po["facility_name"],
                "title": (
                    f"Order {po['recommended_quantity']} {po['unit_of_measure']} of {po['medicine_name']} "
                    f"for {po['facility_name']}"
                ),
                "why_it_matters": (
                    f"Net stock ({po['net_position']} units) is below reorder point ({po['reorder_point_units']}); "
                    f"supplier lead time is {po['lead_time_days']} days."
                ),
                "route": "/procurement",
                "cta_label": "Plan procurement",
            }
        )

    recommended_actions.sort(key=lambda x: -x["priority_score"])

    risk_distribution = [
        {"tier": "Critical", "count": critical_count, "color": "#DC5555"},
        {"tier": "High", "count": high_count, "color": "#E6A23C"},
        {"tier": "Medium", "count": moderate_count, "color": "#5685CF"},
        {"tier": "Low Risk", "count": healthy_count, "color": "#159B70"},
    ]

    return {
        "kpis": {
            "total_facilities": len(facilities),
            "total_medicines_tracked": len(medicines_list),
            "total_active_units": total_active_units,
            "total_usable_units": total_usable_units,
            "total_inventory_value": total_inventory_value,
            "critical_stockouts": critical_count,
            "high_stockouts": high_count,
            "moderate_stockouts": moderate_count,
            "healthy_lines": healthy_count,
            "expiring_30d_value_at_risk": expiring_30d_value,
            "expiring_30d_waste_units": expiring_30d_waste_units,
            "expired_units_on_hand": expired_units,
            "recommended_transfers": len(redist_recs),
            "potential_redistribution_savings": potential_redist_savings,
            "rescuable_expiring_units": rescuable_units,
            "recommended_pos": len(proc_recs),
            "active_transfers": active_transfer_count,
            "open_pos": pending_po_count,
            "network_health_score": network_health_score,
        },
        "risk_distribution": risk_distribution,
        "category_distribution": sorted(
            category_stats.values(), key=lambda c: -c["value"]
        ),
        "facility_matrix": facility_matrix,
        "trend_series": trend_series,
        "todays_recommended_actions": recommended_actions[:6],
        "top_stockout_alerts": assessments[:6],
        "top_redistribution_opportunities": redist_recs[:5],
    }
