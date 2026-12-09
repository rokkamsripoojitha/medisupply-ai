"""Smart redistribution recommendations, preview simulator, and transfer execution endpoints."""

import json
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Facility, InventoryBatch, Medicine, TransferOrder
from app.schemas import (
    TransferDismissRequest,
    TransferExecuteRequest,
    TransferPreviewRequest,
    TransferStatusRequest,
)
from app.security import MUTATION_ROLES, AuthenticatedUser, assert_facility_access, require_roles
from app.services.ledger import (
    DomainValidationError,
    NotFoundError,
    execute_transfer,
    transition_transfer_status,
)
from app.services.redistribution import (
    compute_redistribution_recommendations,
    dismiss_recommendation,
    haversine_km,
    preview_redistribution_impact,
)

router = APIRouter(tags=["Redistribution"])


@router.get("/redistribution/recommendations")
def get_redistribution_recommendations(
    facility_id: int | None = Query(default=None),
    medicine_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Compute constraint-checked inter-facility medicine redistribution plans."""
    return compute_redistribution_recommendations(
        db, facility_id=facility_id, medicine_id=medicine_id
    )


@router.post("/redistribution/preview")
def preview_transfer(
    payload: TransferPreviewRequest,
    db: Session = Depends(get_db),
) -> dict:
    """Preview impact and safety-stock/cold-chain feasibility of a proposed transfer."""
    try:
        return preview_redistribution_impact(
            db,
            source_batch_id=payload.source_batch_id,
            target_facility_id=payload.target_facility_id,
            quantity=payload.quantity,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/redistribution/dismiss")
def dismiss_transfer_recommendation(
    payload: TransferDismissRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Reject/dismiss a transfer recommendation with an audit trail."""
    return dismiss_recommendation(
        db,
        recommendation_id=payload.recommendation_id,
        reason=payload.reason,
        actor_username=user.username,
        actor_role=user.role,
    )


@router.post("/redistribution/execute", status_code=status.HTTP_201_CREATED)
def create_and_execute_transfer(
    payload: TransferExecuteRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Approve (or immediately complete) an inter-facility batch transfer."""
    batch = db.get(InventoryBatch, payload.source_batch_id)
    if not batch:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Source batch not found."
        )
    # Cross-facility isolation: target facilities may only submit a transfer request
    # for source/network admin approval; they cannot unilaterally complete or auto-approve
    # outbound deductions from another facility's batch.
    effective_submit = payload.submit_for_approval
    effective_immediate = payload.immediate_complete
    if user.role != "network_admin":
        if user.facility_id == batch.facility_id:
            if user.role == "inventory_manager":
                if effective_immediate:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Inventory managers must submit transfer requests for administrator approval.",
                    )
                effective_submit = True
        elif user.facility_id == payload.target_facility_id:
            if effective_immediate or not effective_submit:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Target facilities may only submit transfer requests for source or network approval.",
                )
        else:
            assert_facility_access(user, batch.facility_id)

    src_fac = db.get(Facility, batch.facility_id)
    tgt_fac = db.get(Facility, payload.target_facility_id)
    med = db.get(Medicine, batch.medicine_id)
    if not src_fac or not tgt_fac or not med:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Referenced facility or medicine not found.",
        )

    dist_km = haversine_km(
        src_fac.latitude, src_fac.longitude, tgt_fac.latitude, tgt_fac.longitude
    )
    base_fee = 45.0 if med.requires_cold_chain else 25.0
    transport_cost = round(base_fee + dist_km * 0.65, 2)
    value_saved = round(payload.quantity * med.unit_cost, 2)
    rationale = payload.rationale or {
        "summary": f"Operator-approved transfer of {payload.quantity} {med.unit_of_measure} from {src_fac.name} to {tgt_fac.name}.",
        "confidence_score": 90,
    }

    try:
        order = execute_transfer(
            db,
            source_batch_id=payload.source_batch_id,
            target_facility_id=payload.target_facility_id,
            quantity=payload.quantity,
            distance_km=dist_km,
            estimated_transport_cost=transport_cost,
            estimated_value_saved=value_saved,
            rationale=rationale,
            submit_for_approval=effective_submit,
            immediate_complete=effective_immediate,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "id": order.id,
        "reference_code": order.reference_code,
        "status": order.status,
        "quantity": order.quantity,
        "distance_km": order.distance_km,
        "estimated_transport_cost": order.estimated_transport_cost,
        "estimated_value_saved": order.estimated_value_saved,
    }


@router.get("/redistribution/orders")
def list_transfer_orders(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> list[dict]:
    """List historical and active transfer orders."""
    facilities = {f.id: f.name for f in db.scalars(select(Facility))}
    medicines = {m.id: m for m in db.scalars(select(Medicine))}
    batches = {b.id: b for b in db.scalars(select(InventoryBatch))}

    stmt = select(TransferOrder).order_by(TransferOrder.id.desc())
    if status_filter:
        stmt = stmt.where(TransferOrder.status == status_filter)

    orders = list(db.scalars(stmt))
    result: list[dict] = []
    for o in orders:
        med = medicines.get(o.medicine_id)
        batch = batches.get(o.source_batch_id)
        try:
            rationale = json.loads(o.rationale_json)
        except json.JSONDecodeError:
            rationale = {"summary": o.rationale_json}

        result.append(
            {
                "id": o.id,
                "reference_code": o.reference_code,
                "source_facility_id": o.source_facility_id,
                "source_facility_name": facilities.get(o.source_facility_id, "Unknown"),
                "target_facility_id": o.target_facility_id,
                "target_facility_name": facilities.get(o.target_facility_id, "Unknown"),
                "medicine_id": o.medicine_id,
                "medicine_name": med.name if med else "Unknown",
                "unit_of_measure": med.unit_of_measure if med else "",
                "source_batch_id": o.source_batch_id,
                "lot_number": batch.lot_number if batch else "N/A",
                "quantity": o.quantity,
                "status": o.status,
                "distance_km": o.distance_km,
                "estimated_transport_cost": o.estimated_transport_cost,
                "estimated_value_saved": o.estimated_value_saved,
                "rationale": rationale,
                "created_at": o.created_at.isoformat(),
                "completed_at": o.completed_at.isoformat() if o.completed_at else None,
            }
        )
    return result


@router.patch("/redistribution/orders/{order_id}/status")
def update_transfer_order_status(
    order_id: int,
    payload: TransferStatusRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Advance or cancel a transfer order and synchronize reserved/target inventory."""
    order = db.get(TransferOrder, order_id)
    if not order:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Transfer order not found."
        )
    # Enforce role + facility-side permission per transition
    if user.role != "network_admin":
        is_source = user.facility_id == order.source_facility_id
        is_target = user.facility_id == order.target_facility_id
        if payload.status in ("approved", "rejected"):
            if not is_source or user.role != "hospital_admin":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only the source Hospital Administrator or a Network Administrator can approve or reject this transfer.",
                )
        elif payload.status == "in_transit":
            if not is_source:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only the source facility or Network Administrator can dispatch a transfer in transit.",
                )
        elif payload.status == "completed":
            if not (is_source or is_target):
                assert_facility_access(user, order.source_facility_id)
        elif payload.status == "cancelled":
            can_cancel = is_source or (is_target and order.status == "pending_approval")
            if not can_cancel:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Not authorized to cancel this transfer order.",
                )

    try:
        updated = transition_transfer_status(
            db,
            order_id=order_id,
            new_status=payload.status,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "id": updated.id,
        "reference_code": updated.reference_code,
        "status": updated.status,
        "completed_at": updated.completed_at.isoformat() if updated.completed_at else None,
    }
