"""Deduplicated supply-chain Alert Centre service."""

from typing import Any
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AlertAcknowledgement, ProcurementOrder, TransferOrder
from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import compute_stockout_assessments


SEVERITY_ORDER = {"critical": 0, "warning": 1, "info": 2}


def compute_alerts(
    db: Session,
    *,
    severity: str | None = None,
    unread_only: bool = False,
) -> dict[str, Any]:
    """Build deduplicated alerts from live stockout, expiry, transfer, and PO states."""
    ack_map = {
        a.alert_key: a.acknowledged_at.isoformat()
        for a in db.scalars(select(AlertAcknowledgement))
    }

    alerts_by_key: dict[str, dict[str, Any]] = {}

    # 1. Critical & High Stockout Alerts
    assessments = compute_stockout_assessments(db)
    for a in assessments:
        if a["risk_level"] not in ("critical", "high"):
            continue
        key = f"stockout:{a['facility_code']}:{a['medicine_sku']}"
        sev = "critical" if a["risk_level"] == "critical" else "warning"
        alerts_by_key[key] = {
            "alert_key": key,
            "category": "stockout",
            "severity": sev,
            "title": f"{a['medicine_name']} low at {a['facility_name']}",
            "message": (
                f"Estimated {a['days_of_supply']:.1f} days of supply left vs. "
                f"{a['lead_time_days']}-day supplier lead time ({a['usable_stock']} {a['unit_of_measure']} usable)."
            ),
            "facility_id": a["facility_id"],
            "medicine_id": a["medicine_id"],
            "action_label": "Review Stockout Forecast",
            "action_route": "/stockouts",
            "is_read": key in ack_map,
            "acknowledged_at": ack_map.get(key),
        }

    # 2. Expiry & Expired Alerts
    expiry_report = compute_expiry_intelligence(
        db, max_days=60, precomputed_assessments=assessments
    )
    for item in expiry_report["items"]:
        if item["bucket"] == "expired":
            key = f"expiry:expired:{item['lot_number']}"
            alerts_by_key[key] = {
                "alert_key": key,
                "category": "expiry",
                "severity": "critical",
                "title": f"Expired batch Lot {item['lot_number']} ({item['medicine_name']})",
                "message": (
                    f"{item['unreserved_quantity']} {item['unit_of_measure']} at {item['facility_name']} "
                    f"expired {abs(item['days_to_expiry'])}d ago. Quarantine and write off."
                ),
                "facility_id": item["facility_id"],
                "medicine_id": item["medicine_id"],
                "action_label": "Write Off Expired Batch",
                "action_route": "/expiry",
                "is_read": key in ack_map,
                "acknowledged_at": ack_map.get(key),
            }
        elif item["bucket"] in ("critical_7d", "warning_30d") and item["projected_waste_units"] > 0:
            key = f"expiry:risk:{item['lot_number']}"
            sev = "critical" if item["bucket"] == "critical_7d" else "warning"
            alerts_by_key[key] = {
                "alert_key": key,
                "category": "expiry",
                "severity": sev,
                "title": f"Lot {item['lot_number']} expires in {item['days_to_expiry']}d",
                "message": (
                    f"{item['projected_waste_units']} {item['unit_of_measure']} of {item['medicine_name']} "
                    f"at {item['facility_name']} may go unused (${item['value_at_risk']:,.2f} at risk)."
                ),
                "facility_id": item["facility_id"],
                "medicine_id": item["medicine_id"],
                "action_label": (
                    "Redistribute Surplus" if item["can_redistribute"] else "Prioritize Dispensing"
                ),
                "action_route": "/redistribution" if item["can_redistribute"] else "/expiry",
                "is_read": key in ack_map,
                "acknowledged_at": ack_map.get(key),
            }

    # 3. Active & Pending Approval Transfers
    for tr in db.scalars(select(TransferOrder).order_by(TransferOrder.id.desc()).limit(20)):
        if tr.status in ("pending_approval", "approved", "in_transit"):
            key = f"transfer:active:{tr.reference_code}"
            alerts_by_key[key] = {
                "alert_key": key,
                "category": "transfer",
                "severity": "warning" if tr.status == "pending_approval" else "info",
                "title": (
                    f"Transfer {tr.reference_code} pending administrator approval"
                    if tr.status == "pending_approval"
                    else f"Transfer {tr.reference_code} awaiting delivery ({tr.status})"
                ),
                "message": f"{tr.quantity} units reserved/in transit between facilities.",
                "facility_id": tr.target_facility_id,
                "medicine_id": tr.medicine_id,
                "action_label": "Review Transfer",
                "action_route": "/redistribution",
                "is_read": key in ack_map,
                "acknowledged_at": ack_map.get(key),
            }
        elif tr.status == "completed":
            key = f"transfer:done:{tr.reference_code}"
            alerts_by_key[key] = {
                "alert_key": key,
                "category": "transfer",
                "severity": "info",
                "title": f"Transfer {tr.reference_code} completed",
                "message": f"{tr.quantity} units credited to destination facility inventory.",
                "facility_id": tr.target_facility_id,
                "medicine_id": tr.medicine_id,
                "action_label": "View Transfer History",
                "action_route": "/redistribution",
                "is_read": key in ack_map,
                "acknowledged_at": ack_map.get(key),
            }

    # 4. Open Procurement Reminders
    for po in db.scalars(select(ProcurementOrder).where(ProcurementOrder.status == "ordered")):
        key = f"procurement:open:{po.po_number}"
        alerts_by_key[key] = {
            "alert_key": key,
            "category": "procurement",
            "severity": "warning" if po.urgency == "emergency" else "info",
            "title": f"Open PO {po.po_number} ({po.urgency.upper()})",
            "message": f"{po.quantity} units from {po.supplier_name}, expected {po.expected_delivery_date.isoformat()}.",
            "facility_id": po.facility_id,
            "medicine_id": po.medicine_id,
            "action_label": "Track Purchase Order",
            "action_route": "/procurement",
            "is_read": key in ack_map,
            "acknowledged_at": ack_map.get(key),
        }

    all_alerts = list(alerts_by_key.values())
    all_alerts.sort(key=lambda x: (x["is_read"], SEVERITY_ORDER[x["severity"]], x["alert_key"]))

    unread_count = sum(1 for a in all_alerts if not a["is_read"])
    critical_count = sum(1 for a in all_alerts if a["severity"] == "critical" and not a["is_read"])

    filtered = [
        a
        for a in all_alerts
        if (severity is None or a["severity"] == severity)
        and (not unread_only or not a["is_read"])
    ]

    return {
        "total_count": len(all_alerts),
        "unread_count": unread_count,
        "critical_unread_count": critical_count,
        "alerts": filtered,
    }


def acknowledge_alert(
    db: Session,
    *,
    alert_key: str,
    username: str,
) -> None:
    """Mark a single alert key as read."""
    existing = db.scalar(
        select(AlertAcknowledgement).where(AlertAcknowledgement.alert_key == alert_key)
    )
    if existing is None:
        db.add(AlertAcknowledgement(alert_key=alert_key, acknowledged_by=username))
        db.commit()


def acknowledge_all_alerts(db: Session, *, username: str) -> int:
    """Mark all currently active alerts as read."""
    current = compute_alerts(db)
    added = 0
    for alert in current["alerts"]:
        if not alert["is_read"]:
            db.add(
                AlertAcknowledgement(
                    alert_key=alert["alert_key"],
                    acknowledged_by=username,
                )
            )
            added += 1
    if added > 0:
        db.commit()
    return added
