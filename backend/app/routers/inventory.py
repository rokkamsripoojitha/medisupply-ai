"""Batch inventory management, FEFO dispensing, policies, CSV import/export, and ledger endpoints."""

import csv
from datetime import date
import io
from math import ceil
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    Facility,
    FacilityMedicinePolicy,
    InventoryBatch,
    InventoryMovement,
    Medicine,
)
from app.schemas import (
    BatchAdjustRequest,
    BatchCreateRequest,
    CsvImportRequest,
    DispenseRequest,
    PolicyUpdateRequest,
)
from app.security import MUTATION_ROLES, AuthenticatedUser, assert_facility_access, require_roles
from app.services.forecasting import compute_stockout_assessments
from app.services.ledger import (
    ConflictError,
    DomainValidationError,
    NotFoundError,
    adjust_batch,
    commit_csv_import,
    delete_batch_safely,
    dispense_fefo,
    preview_csv_import,
    receive_batch,
    update_facility_policy,
)

router = APIRouter(tags=["Inventory"])


def _sanitize_csv_cell(value: object) -> str:
    """Neutralize spreadsheet formula injection payloads on exported text cells."""
    if value is None:
        return ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


def _query_enriched_inventory(
    db: Session,
    *,
    facility_id: int | None = None,
    medicine_id: int | None = None,
    category: str | None = None,
    status_filter: str | None = None,
    expiry_status: str | None = None,
    stock_status: str | None = None,
    expiry_window_days: int | None = None,
    search: str | None = None,
) -> list[dict]:
    today = date.today()
    facilities = {f.id: f for f in db.scalars(select(Facility))}
    medicines = {m.id: m for m in db.scalars(select(Medicine))}
    policies = {
        (p.facility_id, p.medicine_id): p
        for p in db.scalars(select(FacilityMedicinePolicy))
    }
    assessments = {
        (a["facility_id"], a["medicine_id"]): a
        for a in compute_stockout_assessments(db, facility_id=facility_id, today=today)
    }

    stmt = select(InventoryBatch).order_by(InventoryBatch.expiry_date.asc(), InventoryBatch.id.asc())
    if facility_id is not None:
        stmt = stmt.where(InventoryBatch.facility_id == facility_id)
    if medicine_id is not None:
        stmt = stmt.where(InventoryBatch.medicine_id == medicine_id)
    if status_filter:
        stmt = stmt.where(InventoryBatch.status == status_filter)

    batches = list(db.scalars(stmt))
    query_lower = search.strip().lower() if search else None

    rows: list[dict] = []
    for b in batches:
        fac = facilities[b.facility_id]
        med = medicines[b.medicine_id]
        if med.is_archived:
            continue
        if category and med.category != category:
            continue

        days_left = (b.expiry_date - today).days
        if expiry_window_days is not None and days_left > expiry_window_days:
            continue

        if expiry_status == "expired" and days_left > 0:
            continue
        elif expiry_status == "expiring_7d" and not (0 < days_left <= 7):
            continue
        elif expiry_status == "expiring_30d" and not (0 < days_left <= 30):
            continue
        elif expiry_status == "expiring_60d" and not (0 < days_left <= 60):
            continue
        elif expiry_status == "healthy" and days_left <= 60:
            continue

        assess = assessments.get((b.facility_id, b.medicine_id))
        risk_lvl = assess["risk_level"] if assess else "healthy"
        if stock_status and risk_lvl != stock_status:
            continue

        if query_lower:
            haystack = (
                f"{med.name} {med.generic_name} {med.sku} {b.lot_number} "
                f"{fac.name} {b.supplier_name}"
            ).lower()
            if query_lower not in haystack:
                continue

        policy = policies.get((b.facility_id, b.medicine_id))
        unreserved = max(0, b.quantity - b.reserved_quantity)
        effective_status = "expired" if (b.status == "active" and days_left <= 0) else b.status
        rows.append(
            {
                "id": b.id,
                "facility_id": b.facility_id,
                "facility_code": fac.code,
                "facility_name": fac.name,
                "medicine_id": b.medicine_id,
                "medicine_sku": med.sku,
                "medicine_name": med.name,
                "generic_name": med.generic_name,
                "strength": med.strength,
                "dosage_form": med.dosage_form,
                "manufacturer": med.manufacturer,
                "category": med.category,
                "unit_of_measure": med.unit_of_measure,
                "unit_cost": med.unit_cost,
                "criticality": med.criticality,
                "requires_cold_chain": med.requires_cold_chain,
                "lot_number": b.lot_number,
                "quantity": b.quantity,
                "reserved_quantity": b.reserved_quantity,
                "unreserved_quantity": unreserved,
                "batch_value": round(b.quantity * med.unit_cost, 2),
                "manufacturing_date": b.manufacturing_date.isoformat()
                if b.manufacturing_date
                else None,
                "expiry_date": b.expiry_date.isoformat(),
                "received_date": b.received_date.isoformat(),
                "days_to_expiry": days_left,
                "supplier_name": b.supplier_name,
                "status": effective_status,
                "facility_days_of_supply": assess["days_of_supply"] if assess else None,
                "facility_risk_level": risk_lvl,
                "baseline_daily_demand": policy.baseline_daily_demand if policy else 5.0,
                "lead_time_days": policy.lead_time_days if policy else med.default_lead_time_days,
                "safety_stock_days": policy.safety_stock_days if policy else 5,
                "minimum_stock_units": policy.minimum_stock_units if policy else 20,
            }
        )
    return rows


@router.get("/inventory")
def list_inventory(
    facility_id: int | None = Query(default=None),
    medicine_id: int | None = Query(default=None),
    category: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    expiry_status: str | None = Query(default=None),
    stock_status: str | None = Query(default=None),
    expiry_window_days: int | None = Query(default=None, ge=0),
    search: str | None = Query(default=None, max_length=100),
    sort_by: str = Query(default="expiry_date"),
    sort_dir: str = Query(default="asc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    db: Session = Depends(get_db),
) -> dict:
    """List lot-level inventory with filtering, sorting, and pagination."""
    rows = _query_enriched_inventory(
        db,
        facility_id=facility_id,
        medicine_id=medicine_id,
        category=category,
        status_filter=status_filter,
        expiry_status=expiry_status,
        stock_status=stock_status,
        expiry_window_days=expiry_window_days,
        search=search,
    )

    sort_key_map = {
        "medicine_name": lambda r: r["medicine_name"].lower(),
        "facility_name": lambda r: r["facility_name"].lower(),
        "quantity": lambda r: r["quantity"],
        "unreserved_quantity": lambda r: r["unreserved_quantity"],
        "expiry_date": lambda r: r["days_to_expiry"],
        "batch_value": lambda r: r["batch_value"],
    }
    key_fn = sort_key_map.get(sort_by, sort_key_map["expiry_date"])
    rows.sort(key=key_fn, reverse=(sort_dir.lower() == "desc"))

    total = len(rows)
    total_pages = max(1, ceil(total / page_size))
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    paged_items = rows[start : start + page_size]

    return {
        "items": paged_items,
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@router.get("/inventory/export")
def export_inventory_csv(
    facility_id: int | None = Query(default=None),
    category: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> Response:
    """Export filtered batch inventory as a downloadable CSV file."""
    rows = _query_enriched_inventory(
        db,
        facility_id=facility_id,
        category=category,
        status_filter=status_filter,
        search=search,
    )
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "facility_code",
            "facility_name",
            "medicine_sku",
            "medicine_name",
            "generic_name",
            "category",
            "lot_number",
            "quantity",
            "reserved_quantity",
            "unreserved_quantity",
            "manufacturing_date",
            "expiry_date",
            "days_to_expiry",
            "supplier_name",
            "status",
            "stock_risk",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                _sanitize_csv_cell(r["facility_code"]),
                _sanitize_csv_cell(r["facility_name"]),
                _sanitize_csv_cell(r["medicine_sku"]),
                _sanitize_csv_cell(r["medicine_name"]),
                _sanitize_csv_cell(r["generic_name"]),
                _sanitize_csv_cell(r["category"]),
                _sanitize_csv_cell(r["lot_number"]),
                r["quantity"],
                r["reserved_quantity"],
                r["unreserved_quantity"],
                _sanitize_csv_cell(r["manufacturing_date"] or ""),
                _sanitize_csv_cell(r["expiry_date"]),
                r["days_to_expiry"],
                _sanitize_csv_cell(r["supplier_name"]),
                _sanitize_csv_cell(r["status"]),
                _sanitize_csv_cell(r["facility_risk_level"]),
            ]
        )

    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="medisupply_inventory.csv"'},
    )


@router.post("/inventory/import/preview")
def preview_import(
    payload: CsvImportRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Validate bulk CSV inventory upload and preview rows before committing."""
    if user.role != "network_admin" and user.facility_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Facility-scoped account lacks an assigned facility.",
        )
    restricted = None if user.role == "network_admin" else user.facility_id
    try:
        return preview_csv_import(
            db, csv_text=payload.csv_text, restricted_facility_id=restricted
        )
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/inventory/import/commit", status_code=status.HTTP_201_CREATED)
def commit_import(
    payload: CsvImportRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Commit validated CSV inventory batches atomically."""
    if user.role != "network_admin" and user.facility_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Facility-scoped account lacks an assigned facility.",
        )
    restricted = None if user.role == "network_admin" else user.facility_id
    try:
        return commit_csv_import(
            db,
            csv_text=payload.csv_text,
            restricted_facility_id=restricted,
            actor_username=user.username,
            actor_role=user.role,
        )
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/inventory/batches", status_code=status.HTTP_201_CREATED)
def create_batch(
    payload: BatchCreateRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Receive a new medicine batch into a facility."""
    assert_facility_access(user, payload.facility_id)
    try:
        batch = receive_batch(
            db,
            facility_id=payload.facility_id,
            medicine_id=payload.medicine_id,
            lot_number=payload.lot_number,
            quantity=payload.quantity,
            manufacturing_date=payload.manufacturing_date,
            expiry_date=payload.expiry_date,
            supplier_name=payload.supplier_name,
            notes=payload.notes,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "id": batch.id,
        "lot_number": batch.lot_number,
        "quantity": batch.quantity,
        "expiry_date": batch.expiry_date.isoformat(),
        "status": batch.status,
    }


@router.post("/inventory/consume")
def consume_stock(
    payload: DispenseRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Dispense medicine from a facility using strict FEFO batch deduction."""
    assert_facility_access(user, payload.facility_id)
    try:
        movements = dispense_fefo(
            db,
            facility_id=payload.facility_id,
            medicine_id=payload.medicine_id,
            quantity=payload.quantity,
            notes=payload.notes,
            actor_username=user.username,
            actor_role=user.role,
        )
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "dispensed_quantity": payload.quantity,
        "batches_affected": len(movements),
    }


@router.patch("/inventory/batches/{batch_id}")
def update_batch(
    batch_id: int,
    payload: BatchAdjustRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Adjust batch quantity, dates, supplier, quarantine, or write off expired stock."""
    existing = db.get(InventoryBatch, batch_id)
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found.")
    assert_facility_access(user, existing.facility_id)

    try:
        batch = adjust_batch(
            db,
            batch_id=batch_id,
            action=payload.action,
            new_quantity=payload.new_quantity,
            lot_number=payload.lot_number,
            expiry_date=payload.expiry_date,
            manufacturing_date=payload.manufacturing_date,
            supplier_name=payload.supplier_name,
            notes=payload.notes,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "id": batch.id,
        "lot_number": batch.lot_number,
        "quantity": batch.quantity,
        "reserved_quantity": batch.reserved_quantity,
        "status": batch.status,
    }


@router.delete("/inventory/batches/{batch_id}")
def delete_batch(
    batch_id: int,
    user: AuthenticatedUser = Depends(require_roles("network_admin", "hospital_admin")),
    db: Session = Depends(get_db),
) -> dict:
    """Safely delete an unreferenced batch (Network or Hospital Admin)."""
    existing = db.get(InventoryBatch, batch_id)
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Batch not found.")
    assert_facility_access(user, existing.facility_id)
    try:
        return delete_batch_safely(
            db,
            batch_id=batch_id,
            actor_username=user.username,
            actor_role=user.role,
        )
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.patch("/policies/{facility_id}/{medicine_id}")
def edit_facility_policy(
    facility_id: int,
    medicine_id: int,
    payload: PolicyUpdateRequest,
    user: AuthenticatedUser = Depends(require_roles(*MUTATION_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Update facility-specific consumption baseline, lead time, and safety stock."""
    assert_facility_access(user, facility_id)
    try:
        policy = update_facility_policy(
            db,
            facility_id=facility_id,
            medicine_id=medicine_id,
            baseline_daily_demand=payload.baseline_daily_demand,
            lead_time_days=payload.lead_time_days,
            safety_stock_days=payload.safety_stock_days,
            minimum_stock_units=payload.minimum_stock_units,
            preferred_supplier=payload.preferred_supplier,
            actor_username=user.username,
            actor_role=user.role,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {
        "facility_id": policy.facility_id,
        "medicine_id": policy.medicine_id,
        "baseline_daily_demand": policy.baseline_daily_demand,
        "lead_time_days": policy.lead_time_days,
        "safety_stock_days": policy.safety_stock_days,
        "minimum_stock_units": policy.minimum_stock_units,
        "preferred_supplier": policy.preferred_supplier,
    }


@router.get("/inventory/movements")
def list_movements(
    facility_id: int | None = Query(default=None),
    medicine_id: int | None = Query(default=None),
    limit: int = Query(default=60, ge=1, le=200),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Return recent inventory audit movements."""
    facilities = {f.id: f.name for f in db.scalars(select(Facility))}
    medicines = {m.id: m for m in db.scalars(select(Medicine))}

    stmt = select(InventoryMovement).order_by(InventoryMovement.id.desc()).limit(limit)
    if facility_id is not None:
        stmt = stmt.where(InventoryMovement.facility_id == facility_id)
    if medicine_id is not None:
        stmt = stmt.where(InventoryMovement.medicine_id == medicine_id)

    rows = list(db.scalars(stmt))
    return [
        {
            "id": m.id,
            "facility_id": m.facility_id,
            "facility_name": facilities.get(m.facility_id, "Unknown"),
            "medicine_id": m.medicine_id,
            "medicine_name": medicines[m.medicine_id].name if m.medicine_id in medicines else "Unknown",
            "unit_of_measure": medicines[m.medicine_id].unit_of_measure if m.medicine_id in medicines else "",
            "batch_id": m.batch_id,
            "movement_type": m.movement_type,
            "quantity_delta": m.quantity_delta,
            "balance_after": m.balance_after,
            "reference_code": m.reference_code,
            "notes": m.notes,
            "created_at": m.created_at.isoformat(),
        }
        for m in rows
    ]
