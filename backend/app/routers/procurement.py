"""Intelligent procurement planning and PO lifecycle endpoints."""

import json
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Facility, Medicine, ProcurementOrder
from app.schemas import ProcurementCreateRequest, ProcurementStatusRequest
from app.security import MUTATION_ROLES, AuthenticatedUser, assert_facility_access, require_roles
from app.services.ledger import (
    DomainValidationError,
    NotFoundError,
    create_procurement_order,
    transition_procurement_status,
)
from app.services.procurement import compute_procurement_recommendations

router = APIRouter(tags=["Procurement"])


@router.get("/procurement/recommendations")
def get_procurement_recommendations(
    facility_id: int | None = Query(default=None),
    include_redistribution: bool = Query(default=True),
    demand_multiplier: float = Query(default=1.0, ge=0.25, le=4.0),
    lead_time_delta_days: int = Query(default=0, ge=-5, le=30),
    safety_days_override: int | None = Query(default=None, ge=1, le=60),
    review_period_days: int | None = Query(default=None, ge=7, le=90),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Return prioritized supplier purchase order suggestions with adjustable assumptions."""
    return compute_procurement_recommendations(
        db,
        facility_id=facility_id,
        include_redistribution=include_redistribution,
        demand_multiplier=demand_multiplier,
        lead_time_delta_days=lead_time_delta_days,
        safety_days_override=safety_days_override,
        review_period_days=review_period_days,
    )


@router.get("/procurement/orders")
def list_procurement_orders(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> list[dict]:
    """List external procurement purchase orders."""
    facilities = {f.id: f.name for f in db.scalars(select(Facility))}
    medicines = {m.id: m for m in db.scalars(select(Medicine))}

    stmt = select(ProcurementOrder).order_by(ProcurementOrder.id.desc())
    if status_filter:
        stmt = stmt.where(ProcurementOrder.status == status_filter)

    rows = []
    for po in db.scalars(stmt):
        med = medicines.get(po.medicine_id)
        try:
            rationale = json.loads(po.rationale_json)
        except json.JSONDecodeError:
            rationale = {"summary": po.rationale_json}
        rows.append(
            {
                "id": po.id,
                "po_number": po.po_number,
                "facility_id": po.facility_id,
                "facility_name": facilities.get(po.facility_id, "Unknown"),
                "medicine_id": po.medicine_id,
                "medicine_name": med.name if med else "Unknown",
                "unit_of_measure": med.unit_of_measure if med else "",
                "quantity": po.quantity,
                "unit_cost": po.unit_cost,
                "total_cost": po.total_cost,
                "supplier_name": po.supplier_name,
                "lead_time_days": po.lead_time_days,
                "expected_delivery_date": po.expected_delivery_date.isoformat(),
                "urgency": po.urgency,
                "status": po.status,
                "rationale": rationale,
                "created_at": po.created_at.isoformat(),
                "received_at": po.received_at.isoformat() if po.received_at else None,
            }
        )
    return rows


@router.post("/procurement/orders", status_code=status.HTTP_201_CREATED)
def submit_procurement_order(
    payload: ProcurementCreateRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Create a new supplier purchase order."""
    assert_facility_access(user, payload.facility_id)
    rationale = payload.rationale or {
        "summary": f"Purchase order created for {payload.quantity} units ({payload.urgency}).",
        "confidence_score": 88,
    }
    try:
        po = create_procurement_order(
            db,
            facility_id=payload.facility_id,
            medicine_id=payload.medicine_id,
            quantity=payload.quantity,
            supplier_name=payload.supplier_name,
            lead_time_days=payload.lead_time_days,
            urgency=payload.urgency,
            rationale=rationale,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "id": po.id,
        "po_number": po.po_number,
        "status": po.status,
        "total_cost": po.total_cost,
        "expected_delivery_date": po.expected_delivery_date.isoformat(),
    }


@router.patch("/procurement/orders/{po_id}/status")
def update_procurement_order_status(
    po_id: int,
    payload: ProcurementStatusRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Receive (creates new inventory batch) or cancel a procurement order."""
    existing = db.get(ProcurementOrder, po_id)
    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Procurement order not found."
        )
    assert_facility_access(user, existing.facility_id)

    try:
        po = transition_procurement_status(
            db,
            po_id=po_id,
            new_status=payload.status,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "id": po.id,
        "po_number": po.po_number,
        "status": po.status,
        "received_at": po.received_at.isoformat() if po.received_at else None,
    }
