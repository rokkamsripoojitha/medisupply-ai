"""Facility comparison and drill-down endpoints."""

from collections import defaultdict
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Facility, InventoryBatch, Medicine
from app.schemas import FacilityUpdateRequest
from app.security import AuthenticatedUser, require_roles
from app.services.forecasting import compute_stockout_assessments
from app.services.ledger import record_audit

router = APIRouter(tags=["Facilities"])


@router.get("/facilities")
def list_facilities(db: Session = Depends(get_db)) -> list[dict]:
    """Return all healthcare facilities with utilization, risk counts, and average coverage."""
    today = date.today()
    facilities = list(db.scalars(select(Facility).order_by(Facility.id.asc())))
    batches = list(
        db.scalars(
            select(InventoryBatch).where(
                InventoryBatch.status == "active",
                InventoryBatch.expiry_date > today,
            )
        )
    )
    medicines = {m.id: m for m in db.scalars(select(Medicine))}
    assessments = compute_stockout_assessments(db, today=today)

    units_by_fac: dict[int, int] = defaultdict(int)
    value_by_fac: dict[int, float] = defaultdict(float)
    for b in batches:
        med = medicines.get(b.medicine_id)
        if not med or med.is_archived:
            continue
        units_by_fac[b.facility_id] += b.quantity
        value_by_fac[b.facility_id] += b.quantity * med.unit_cost

    risk_counts: dict[int, dict[str, int]] = defaultdict(
        lambda: {"critical": 0, "high": 0, "moderate": 0, "healthy": 0}
    )
    dos_by_fac: dict[int, list[float]] = defaultdict(list)
    for a in assessments:
        risk_counts[a["facility_id"]][a["risk_level"]] += 1
        dos_by_fac[a["facility_id"]].append(min(60.0, a["days_of_supply"]))

    return [
        {
            "id": f.id,
            "code": f.code,
            "name": f.name,
            "facility_type": f.facility_type,
            "region": f.region,
            "latitude": f.latitude,
            "longitude": f.longitude,
            "storage_capacity_units": f.storage_capacity_units,
            "cold_chain_capable": f.cold_chain_capable,
            "active_units": units_by_fac[f.id],
            "utilization_pct": round(
                min(100.0, (units_by_fac[f.id] / max(1, f.storage_capacity_units)) * 100), 1
            ),
            "inventory_value": round(value_by_fac[f.id], 2),
            "avg_days_of_supply": round(
                sum(dos_by_fac[f.id]) / len(dos_by_fac[f.id]), 1
            )
            if dos_by_fac[f.id]
            else 0.0,
            "risk_counts": risk_counts[f.id],
        }
        for f in facilities
    ]


@router.get("/facilities/{facility_id}")
def get_facility_detail(facility_id: int, db: Session = Depends(get_db)) -> dict:
    """Return single facility details and medicine-level risk assessments."""
    fac = db.get(Facility, facility_id)
    if not fac:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found."
        )
    assessments = compute_stockout_assessments(db, facility_id=facility_id)
    return {
        "id": fac.id,
        "code": fac.code,
        "name": fac.name,
        "facility_type": fac.facility_type,
        "region": fac.region,
        "storage_capacity_units": fac.storage_capacity_units,
        "cold_chain_capable": fac.cold_chain_capable,
        "assessments": assessments,
    }


@router.patch("/facilities/{facility_id}")
def update_facility(
    facility_id: int,
    payload: FacilityUpdateRequest,
    admin: AuthenticatedUser = Depends(require_roles("network_admin")),
    db: Session = Depends(get_db),
) -> dict:
    """Update facility name, region, storage capacity, or cold-chain capability."""
    fac = db.get(Facility, facility_id)
    if not fac:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found."
        )
    if payload.name is not None:
        fac.name = payload.name.strip()
    if payload.region is not None:
        fac.region = payload.region.strip()
    if payload.storage_capacity_units is not None:
        fac.storage_capacity_units = payload.storage_capacity_units
    if payload.cold_chain_capable is not None:
        fac.cold_chain_capable = payload.cold_chain_capable

    record_audit(
        db,
        actor_username=admin.username,
        actor_role=admin.role,
        action="facility.updated",
        entity_type="facility",
        entity_id=fac.id,
        facility_id=fac.id,
        summary=f"Updated facility settings for {fac.name}.",
    )
    db.commit()
    db.refresh(fac)
    return {
        "id": fac.id,
        "code": fac.code,
        "name": fac.name,
        "region": fac.region,
        "storage_capacity_units": fac.storage_capacity_units,
        "cold_chain_capable": fac.cold_chain_capable,
    }
