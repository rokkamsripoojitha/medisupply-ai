"""Medicine catalog CRUD, network-wide medicine search, and Medicine Intelligence Profile."""

from collections import defaultdict
from datetime import date, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    ConsumptionLog,
    Facility,
    FacilityMedicinePolicy,
    InventoryBatch,
    Medicine,
    ProcurementOrder,
    TransferOrder,
)
from app.schemas import MedicineCreateRequest, MedicineUpdateRequest
from app.security import AuthenticatedUser, require_roles
from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import compute_stockout_assessments
from app.services.ledger import (
    ConflictError,
    DomainValidationError,
    NotFoundError,
    archive_or_delete_medicine,
    create_medicine,
    update_medicine,
)
from app.services.procurement import compute_procurement_recommendations
from app.services.redistribution import compute_redistribution_recommendations

router = APIRouter(tags=["Medicines"])


@router.get("/medicines")
def list_medicines(
    category: str | None = Query(default=None),
    criticality: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    search: str | None = Query(default=None, max_length=100),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Return medicine catalog with network-wide active unit totals."""
    today = date.today()
    stmt = select(Medicine).order_by(Medicine.name.asc())
    if not include_archived:
        stmt = stmt.where(Medicine.is_archived.is_(False))
    if category:
        stmt = stmt.where(Medicine.category == category)
    if criticality:
        stmt = stmt.where(Medicine.criticality == criticality)

    medicines = list(db.scalars(stmt))
    totals: dict[int, int] = defaultdict(int)
    for b in db.scalars(
        select(InventoryBatch).where(
            InventoryBatch.status == "active",
            InventoryBatch.expiry_date > today,
        )
    ):
        totals[b.medicine_id] += max(0, b.quantity - b.reserved_quantity)

    q_lower = search.strip().lower() if search else None
    results = []
    for m in medicines:
        if q_lower and q_lower not in f"{m.name} {m.generic_name} {m.sku}".lower():
            continue
        results.append(
            {
                "id": m.id,
                "sku": m.sku,
                "name": m.name,
                "generic_name": m.generic_name,
                "category": m.category,
                "strength": m.strength,
                "dosage_form": m.dosage_form,
                "manufacturer": m.manufacturer,
                "description": m.description,
                "storage_requirements": m.storage_requirements,
                "unit_of_measure": m.unit_of_measure,
                "unit_cost": m.unit_cost,
                "criticality": m.criticality,
                "requires_cold_chain": m.requires_cold_chain,
                "default_lead_time_days": m.default_lead_time_days,
                "min_transfer_shelf_life_days": m.min_transfer_shelf_life_days,
                "default_supplier": m.default_supplier,
                "is_archived": m.is_archived,
                "network_usable_units": totals[m.id],
            }
        )
    return results


@router.get("/medicines/network-search")
def network_medicine_search(
    query: str = Query(default="", max_length=100),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Search medicines across all facilities showing availability and redistribution eligibility."""
    q_lower = query.strip().lower()
    medicines = list(
        db.scalars(
            select(Medicine).where(Medicine.is_archived.is_(False)).order_by(Medicine.name.asc())
        )
    )
    if q_lower:
        medicines = [
            m
            for m in medicines
            if q_lower in f"{m.name} {m.generic_name} {m.sku} {m.category}".lower()
        ]

    assessments = compute_stockout_assessments(db)
    redist_recs = compute_redistribution_recommendations(db)
    surplus_sources: dict[tuple[int, int], int] = defaultdict(int)
    for r in redist_recs:
        surplus_sources[(r["source_facility_id"], r["medicine_id"])] += r["recommended_quantity"]

    assess_by_med: dict[int, list[dict]] = defaultdict(list)
    for a in assessments:
        assess_by_med[a["medicine_id"]].append(a)

    output = []
    for m in medicines:
        fac_rows = []
        for a in assess_by_med.get(m.id, []):
            transferable_surplus = max(
                0, a["usable_stock"] - a["safety_stock_units"]
            )
            fac_rows.append(
                {
                    "facility_id": a["facility_id"],
                    "facility_name": a["facility_name"],
                    "facility_code": a["facility_code"],
                    "usable_stock": a["usable_stock"],
                    "days_of_supply": a["days_of_supply"],
                    "risk_level": a["risk_level"],
                    "eligible_for_redistribution": transferable_surplus > 0
                    and a["days_of_supply"] >= 14,
                    "transferable_surplus_units": transferable_surplus,
                    "active_recommended_outbound": surplus_sources.get((a["facility_id"], m.id), 0),
                }
            )
        output.append(
            {
                "medicine_id": m.id,
                "sku": m.sku,
                "name": m.name,
                "generic_name": m.generic_name,
                "category": m.category,
                "strength": m.strength,
                "dosage_form": m.dosage_form,
                "unit_of_measure": m.unit_of_measure,
                "requires_cold_chain": m.requires_cold_chain,
                "total_network_usable": sum(r["usable_stock"] for r in fac_rows),
                "facilities": fac_rows,
            }
        )
    return output


@router.post("/medicines", status_code=status.HTTP_201_CREATED)
def create_medicine_endpoint(
    payload: MedicineCreateRequest,
    user: AuthenticatedUser = Depends(require_roles("network_admin", "hospital_admin")),
    db: Session = Depends(get_db),
) -> dict:
    """Create a new medicine catalog item (Network or Hospital Admin)."""
    try:
        med = create_medicine(
            db,
            sku=payload.sku,
            name=payload.name,
            generic_name=payload.generic_name,
            category=payload.category,
            strength=payload.strength,
            dosage_form=payload.dosage_form,
            manufacturer=payload.manufacturer,
            description=payload.description,
            storage_requirements=payload.storage_requirements,
            unit_of_measure=payload.unit_of_measure,
            unit_cost=payload.unit_cost,
            criticality=payload.criticality,
            requires_cold_chain=payload.requires_cold_chain,
            default_lead_time_days=payload.default_lead_time_days,
            min_transfer_shelf_life_days=payload.min_transfer_shelf_life_days,
            default_supplier=payload.default_supplier,
            actor_username=user.username,
            actor_role=user.role,
        )
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {"id": med.id, "sku": med.sku, "name": med.name}


@router.patch("/medicines/{medicine_id}")
def update_medicine_endpoint(
    medicine_id: int,
    payload: MedicineUpdateRequest,
    user: AuthenticatedUser = Depends(require_roles("network_admin", "hospital_admin")),
    db: Session = Depends(get_db),
) -> dict:
    """Update medicine catalog details."""
    try:
        med = update_medicine(
            db,
            medicine_id=medicine_id,
            updates=payload.model_dump(exclude_unset=True),
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"id": med.id, "sku": med.sku, "name": med.name, "is_archived": med.is_archived}


@router.delete("/medicines/{medicine_id}")
def delete_or_archive_medicine_endpoint(
    medicine_id: int,
    archive_only: bool = Query(default=False),
    user: AuthenticatedUser = Depends(require_roles("network_admin")),
    db: Session = Depends(get_db),
) -> dict:
    """Safely archive or delete a medicine (Network Admin only)."""
    try:
        return archive_or_delete_medicine(
            db,
            medicine_id=medicine_id,
            archive_only=archive_only,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/medicines/{medicine_id}/profile")
def get_medicine_intelligence_profile(
    medicine_id: int,
    db: Session = Depends(get_db),
) -> dict:
    """Return 360-degree Medicine Intelligence Profile across the healthcare network."""
    med = db.get(Medicine, medicine_id)
    if not med:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Medicine not found.")

    today = date.today()
    facilities = {f.id: f for f in db.scalars(select(Facility))}
    policies = {
        p.facility_id: p
        for p in db.scalars(
            select(FacilityMedicinePolicy).where(FacilityMedicinePolicy.medicine_id == medicine_id)
        )
    }

    assessments = compute_stockout_assessments(db, medicine_id=medicine_id, today=today)
    expiry_all = compute_expiry_intelligence(db, max_days=3650, today=today)
    med_expiry = [i for i in expiry_all["items"] if i["medicine_id"] == medicine_id]
    redist_recs = compute_redistribution_recommendations(db, medicine_id=medicine_id, today=today)
    proc_recs = [
        p for p in compute_procurement_recommendations(db, today=today) if p["medicine_id"] == medicine_id
    ]

    batches = list(
        db.scalars(
            select(InventoryBatch)
            .where(InventoryBatch.medicine_id == medicine_id)
            .order_by(InventoryBatch.expiry_date.asc())
        )
    )
    batch_rows = [
        {
            "id": b.id,
            "facility_id": b.facility_id,
            "facility_name": facilities[b.facility_id].name,
            "lot_number": b.lot_number,
            "quantity": b.quantity,
            "reserved_quantity": b.reserved_quantity,
            "manufacturing_date": b.manufacturing_date.isoformat() if b.manufacturing_date else None,
            "expiry_date": b.expiry_date.isoformat(),
            "days_to_expiry": (b.expiry_date - today).days,
            "supplier_name": b.supplier_name,
            "status": b.status,
        }
        for b in batches
    ]

    # 30-day aggregated network consumption trend for this medicine
    logs = list(
        db.scalars(
            select(ConsumptionLog)
            .where(
                ConsumptionLog.medicine_id == medicine_id,
                ConsumptionLog.log_date >= today - timedelta(days=30),
            )
            .order_by(ConsumptionLog.log_date.asc())
        )
    )
    daily_totals: dict[date, int] = defaultdict(int)
    for log in logs:
        daily_totals[log.log_date] += log.units_consumed
    consumption_trend = [
        {"date": dt.isoformat(), "units_consumed": daily_totals[dt]}
        for dt in sorted(daily_totals.keys())
    ]

    transfers = [
        {
            "id": t.id,
            "reference_code": t.reference_code,
            "source_facility_name": facilities[t.source_facility_id].name,
            "target_facility_name": facilities[t.target_facility_id].name,
            "quantity": t.quantity,
            "status": t.status,
            "created_at": t.created_at.isoformat(),
        }
        for t in db.scalars(
            select(TransferOrder)
            .where(TransferOrder.medicine_id == medicine_id)
            .order_by(TransferOrder.id.desc())
            .limit(20)
        )
    ]

    procurements = [
        {
            "id": p.id,
            "po_number": p.po_number,
            "facility_name": facilities[p.facility_id].name,
            "quantity": p.quantity,
            "total_cost": p.total_cost,
            "supplier_name": p.supplier_name,
            "urgency": p.urgency,
            "status": p.status,
            "expected_delivery_date": p.expected_delivery_date.isoformat(),
        }
        for p in db.scalars(
            select(ProcurementOrder)
            .where(ProcurementOrder.medicine_id == medicine_id)
            .order_by(ProcurementOrder.id.desc())
            .limit(20)
        )
    ]

    return {
        "medicine": {
            "id": med.id,
            "sku": med.sku,
            "name": med.name,
            "generic_name": med.generic_name,
            "category": med.category,
            "strength": med.strength,
            "dosage_form": med.dosage_form,
            "manufacturer": med.manufacturer,
            "description": med.description,
            "storage_requirements": med.storage_requirements,
            "unit_of_measure": med.unit_of_measure,
            "unit_cost": med.unit_cost,
            "criticality": med.criticality,
            "requires_cold_chain": med.requires_cold_chain,
            "default_lead_time_days": med.default_lead_time_days,
            "min_transfer_shelf_life_days": med.min_transfer_shelf_life_days,
            "default_supplier": med.default_supplier,
            "is_archived": med.is_archived,
        },
        "facility_stock": [
            {
                **a,
                "minimum_stock_units": policies[a["facility_id"]].minimum_stock_units
                if a["facility_id"] in policies
                else 0,
            }
            for a in assessments
        ],
        "batches": batch_rows,
        "consumption_trend": consumption_trend,
        "expiry_risks": med_expiry,
        "transfer_history": transfers,
        "procurement_history": procurements,
        "ai_recommendations": {
            "redistribution": redist_recs,
            "procurement": proc_recs,
        },
    }
