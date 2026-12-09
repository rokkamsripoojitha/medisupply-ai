"""Atomic inventory, medicine catalog CRUD, CSV import, and governance audit operations."""

import csv
from datetime import date, timedelta
import io
import json
import uuid
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    AuditLog,
    ConsumptionLog,
    Facility,
    FacilityMedicinePolicy,
    InventoryBatch,
    InventoryMovement,
    Medicine,
    ProcurementOrder,
    TransferOrder,
    utc_now,
)


class DomainValidationError(ValueError):
    """Raised when an inventory or supply-chain rule is violated."""


class ConflictError(ValueError):
    """Raised when a record cannot be hard-deleted due to transaction history."""


class NotFoundError(LookupError):
    """Raised when a referenced entity does not exist."""


def _generate_ref(prefix: str) -> str:
    return f"{prefix}-{date.today().strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"


def record_audit(
    db: Session,
    *,
    actor_username: str,
    actor_role: str,
    action: str,
    entity_type: str,
    entity_id: str | int,
    facility_id: int | None,
    summary: str,
    details: dict | None = None,
) -> AuditLog:
    """Append an immutable governance audit log record to the current transaction."""
    entry = AuditLog(
        actor_username=actor_username,
        actor_role=actor_role,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        facility_id=facility_id,
        summary=summary[:255],
        details_json=json.dumps(details or {}),
    )
    db.add(entry)
    return entry


def create_medicine(
    db: Session,
    *,
    sku: str,
    name: str,
    generic_name: str,
    category: str,
    strength: str,
    dosage_form: str,
    manufacturer: str,
    description: str = "",
    storage_requirements: str = "Controlled room temperature (15-25C)",
    unit_of_measure: str,
    unit_cost: float,
    criticality: str,
    requires_cold_chain: bool,
    default_lead_time_days: int,
    min_transfer_shelf_life_days: int,
    default_supplier: str,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> Medicine:
    """Create a new medicine catalog entry and initialize facility stocking policies."""
    existing = db.scalar(select(Medicine).where(Medicine.sku == sku.strip().upper()))
    if existing is not None:
        raise DomainValidationError(f"Medicine with SKU '{sku.strip().upper()}' already exists.")

    med = Medicine(
        sku=sku.strip().upper(),
        name=name.strip(),
        generic_name=generic_name.strip(),
        category=category.strip(),
        strength=strength.strip(),
        dosage_form=dosage_form.strip(),
        manufacturer=manufacturer.strip(),
        description=description.strip(),
        storage_requirements=storage_requirements.strip(),
        unit_of_measure=unit_of_measure.strip(),
        unit_cost=round(unit_cost, 2),
        criticality=criticality,
        requires_cold_chain=requires_cold_chain,
        default_lead_time_days=default_lead_time_days,
        min_transfer_shelf_life_days=min_transfer_shelf_life_days,
        default_supplier=default_supplier.strip(),
        is_archived=False,
    )
    db.add(med)
    db.flush()

    safety_map = {"critical": 7, "high": 5, "standard": 4}
    for fac in db.scalars(select(Facility)):
        if med.requires_cold_chain and not fac.cold_chain_capable:
            continue
        db.add(
            FacilityMedicinePolicy(
                facility_id=fac.id,
                medicine_id=med.id,
                baseline_daily_demand=5.0,
                lead_time_days=med.default_lead_time_days,
                safety_stock_days=safety_map.get(med.criticality, 5),
                minimum_stock_units=25,
                review_period_days=21,
                preferred_supplier=med.default_supplier,
            )
        )

    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="medicine.created",
        entity_type="medicine",
        entity_id=med.id,
        facility_id=None,
        summary=f"Created medicine {med.name} ({med.sku}).",
        details={"sku": med.sku, "category": med.category},
    )
    db.commit()
    db.refresh(med)
    return med


def update_medicine(
    db: Session,
    *,
    medicine_id: int,
    updates: dict,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> Medicine:
    """Update medicine catalog attributes."""
    med = db.get(Medicine, medicine_id)
    if not med:
        raise NotFoundError(f"Medicine {medicine_id} not found.")

    for field, value in updates.items():
        if value is not None and hasattr(med, field):
            setattr(med, field, value.strip() if isinstance(value, str) else value)

    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="medicine.updated",
        entity_type="medicine",
        entity_id=med.id,
        facility_id=None,
        summary=f"Updated medicine {med.name} ({med.sku}).",
        details={"updated_fields": [k for k, v in updates.items() if v is not None]},
    )
    db.commit()
    db.refresh(med)
    return med


def archive_or_delete_medicine(
    db: Session,
    *,
    medicine_id: int,
    archive_only: bool = False,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> dict:
    """Safely archive a medicine or delete if unreferenced by transactions."""
    med = db.get(Medicine, medicine_id)
    if not med:
        raise NotFoundError(f"Medicine {medicine_id} not found.")

    transfer_refs = (
        db.scalar(
            select(func.count())
            .select_from(TransferOrder)
            .where(TransferOrder.medicine_id == medicine_id)
        )
        or 0
    )
    po_refs = (
        db.scalar(
            select(func.count())
            .select_from(ProcurementOrder)
            .where(ProcurementOrder.medicine_id == medicine_id)
        )
        or 0
    )
    batch_refs = (
        db.scalar(
            select(func.count())
            .select_from(InventoryBatch)
            .where(InventoryBatch.medicine_id == medicine_id, InventoryBatch.quantity > 0)
        )
        or 0
    )
    movement_refs = (
        db.scalar(
            select(func.count())
            .select_from(InventoryMovement)
            .where(InventoryMovement.medicine_id == medicine_id)
        )
        or 0
    )

    has_history = (transfer_refs + po_refs + batch_refs + movement_refs) > 0
    if has_history and not archive_only:
        raise ConflictError(
            f"Cannot permanently delete {med.name}: referenced by {transfer_refs} transfers, "
            f"{po_refs} purchase orders, {batch_refs} active batches, and {movement_refs} stock movements. "
            "Archive it instead to preserve audit history."
        )

    if archive_only or has_history:
        med.is_archived = True
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action="medicine.archived",
            entity_type="medicine",
            entity_id=med.id,
            facility_id=None,
            summary=f"Archived medicine {med.name} ({med.sku}) while preserving transaction history.",
        )
        db.commit()
        return {"status": "archived", "medicine_id": med.id}

    name, sku = med.name, med.sku
    db.delete(med)
    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="medicine.deleted",
        entity_type="medicine",
        entity_id=medicine_id,
        facility_id=None,
        summary=f"Deleted unreferenced medicine {name} ({sku}).",
    )
    db.commit()
    return {"status": "deleted", "medicine_id": medicine_id}


def update_facility_policy(
    db: Session,
    *,
    facility_id: int,
    medicine_id: int,
    baseline_daily_demand: float | None = None,
    lead_time_days: int | None = None,
    safety_stock_days: int | None = None,
    minimum_stock_units: int | None = None,
    preferred_supplier: str | None = None,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> FacilityMedicinePolicy:
    """Create or update facility-specific demand, lead time, and safety stock policy."""
    fac = db.get(Facility, facility_id)
    med = db.get(Medicine, medicine_id)
    if not fac or not med:
        raise NotFoundError("Facility or medicine not found.")

    policy = db.scalar(
        select(FacilityMedicinePolicy).where(
            FacilityMedicinePolicy.facility_id == facility_id,
            FacilityMedicinePolicy.medicine_id == medicine_id,
        )
    )
    if policy is None:
        policy = FacilityMedicinePolicy(
            facility_id=facility_id,
            medicine_id=medicine_id,
            baseline_daily_demand=baseline_daily_demand or 5.0,
            lead_time_days=lead_time_days or med.default_lead_time_days,
            safety_stock_days=safety_stock_days or 5,
            minimum_stock_units=minimum_stock_units or 20,
            review_period_days=21,
            preferred_supplier=(preferred_supplier or med.default_supplier).strip(),
        )
        db.add(policy)
    else:
        if baseline_daily_demand is not None:
            policy.baseline_daily_demand = baseline_daily_demand
        if lead_time_days is not None:
            policy.lead_time_days = lead_time_days
        if safety_stock_days is not None:
            policy.safety_stock_days = safety_stock_days
        if minimum_stock_units is not None:
            policy.minimum_stock_units = minimum_stock_units
        if preferred_supplier is not None and preferred_supplier.strip():
            policy.preferred_supplier = preferred_supplier.strip()

    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="policy.updated",
        entity_type="facility_policy",
        entity_id=f"{facility_id}:{medicine_id}",
        facility_id=facility_id,
        summary=f"Updated stocking policy for {med.name} at {fac.name}.",
    )
    db.commit()
    db.refresh(policy)
    return policy


def receive_batch(
    db: Session,
    *,
    facility_id: int,
    medicine_id: int,
    lot_number: str,
    quantity: int,
    expiry_date: date,
    supplier_name: str,
    manufacturing_date: date | None = None,
    notes: str = "Stock receipt",
    reference_code: str | None = None,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> InventoryBatch:
    """Create a new active inventory batch and record an audit movement."""
    if quantity <= 0:
        raise DomainValidationError("Batch receipt quantity must be greater than zero.")
    today = date.today()
    if expiry_date <= today:
        raise DomainValidationError("Cannot receive an already expired medicine batch.")
    if manufacturing_date is not None and manufacturing_date >= expiry_date:
        raise DomainValidationError("Manufacturing date must be earlier than expiry date.")

    facility = db.get(Facility, facility_id)
    if not facility:
        raise NotFoundError(f"Facility {facility_id} not found.")

    medicine = db.get(Medicine, medicine_id)
    if not medicine:
        raise NotFoundError(f"Medicine {medicine_id} not found.")
    if medicine.is_archived:
        raise DomainValidationError(f"Cannot receive stock for archived medicine {medicine.name}.")

    if medicine.requires_cold_chain and not facility.cold_chain_capable:
        raise DomainValidationError(
            f"{facility.name} lacks cold-chain storage required for {medicine.name}."
        )

    cleaned_lot = lot_number.strip()
    dup_lot = db.scalar(
        select(InventoryBatch).where(
            InventoryBatch.facility_id == facility_id,
            InventoryBatch.medicine_id == medicine_id,
            func.upper(InventoryBatch.lot_number) == cleaned_lot.upper(),
            InventoryBatch.quantity > 0,
        )
    )
    if dup_lot is not None:
        raise DomainValidationError(
            f"Batch lot '{cleaned_lot}' already exists in active stock at {facility.name}."
        )

    batch = InventoryBatch(
        facility_id=facility_id,
        medicine_id=medicine_id,
        lot_number=cleaned_lot,
        quantity=quantity,
        reserved_quantity=0,
        manufacturing_date=manufacturing_date,
        expiry_date=expiry_date,
        received_date=today,
        supplier_name=supplier_name.strip() or medicine.default_supplier,
        status="active",
    )
    db.add(batch)
    db.flush()

    # Ensure facility policy exists
    existing_policy = db.scalar(
        select(FacilityMedicinePolicy).where(
            FacilityMedicinePolicy.facility_id == facility_id,
            FacilityMedicinePolicy.medicine_id == medicine_id,
        )
    )
    if existing_policy is None:
        db.add(
            FacilityMedicinePolicy(
                facility_id=facility_id,
                medicine_id=medicine_id,
                baseline_daily_demand=4.0,
                lead_time_days=medicine.default_lead_time_days,
                safety_stock_days=5,
                minimum_stock_units=20,
                review_period_days=21,
                preferred_supplier=medicine.default_supplier,
            )
        )

    db.add(
        InventoryMovement(
            facility_id=facility_id,
            medicine_id=medicine_id,
            batch_id=batch.id,
            movement_type="receipt",
            quantity_delta=quantity,
            balance_after=quantity,
            reference_code=reference_code,
            notes=notes,
        )
    )
    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="batch.created",
        entity_type="inventory_batch",
        entity_id=batch.id,
        facility_id=facility_id,
        summary=f"Received {quantity} {medicine.unit_of_measure} of {medicine.name} (Lot {batch.lot_number}) at {facility.name}.",
    )
    db.commit()
    db.refresh(batch)
    return batch


def dispense_fefo(
    db: Session,
    *,
    facility_id: int,
    medicine_id: int,
    quantity: int,
    notes: str = "Clinical dispensing (FEFO)",
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> list[InventoryMovement]:
    """Dispense stock using First-Expired, First-Out across active unreserved batches."""
    if quantity <= 0:
        raise DomainValidationError("Dispense quantity must be greater than zero.")

    today = date.today()
    batches = list(
        db.scalars(
            select(InventoryBatch)
            .where(
                InventoryBatch.facility_id == facility_id,
                InventoryBatch.medicine_id == medicine_id,
                InventoryBatch.status == "active",
                InventoryBatch.expiry_date > today,
                InventoryBatch.quantity > InventoryBatch.reserved_quantity,
            )
            .order_by(InventoryBatch.expiry_date.asc(), InventoryBatch.id.asc())
        )
    )

    available = sum(b.quantity - b.reserved_quantity for b in batches)
    if available < quantity:
        raise DomainValidationError(
            f"Insufficient unreserved usable stock ({available} available, {quantity} requested)."
        )

    remaining = quantity
    movements: list[InventoryMovement] = []
    for batch in batches:
        if remaining == 0:
            break
        batch_avail = batch.quantity - batch.reserved_quantity
        take = min(batch_avail, remaining)
        batch.quantity -= take
        if batch.quantity == 0:
            batch.status = "depleted"
        remaining -= take

        mv = InventoryMovement(
            facility_id=facility_id,
            medicine_id=medicine_id,
            batch_id=batch.id,
            movement_type="dispense",
            quantity_delta=-take,
            balance_after=batch.quantity,
            notes=notes,
        )
        db.add(mv)
        movements.append(mv)

    log = db.scalar(
        select(ConsumptionLog).where(
            ConsumptionLog.facility_id == facility_id,
            ConsumptionLog.medicine_id == medicine_id,
            ConsumptionLog.log_date == today,
        )
    )
    if log is None:
        db.add(
            ConsumptionLog(
                facility_id=facility_id,
                medicine_id=medicine_id,
                log_date=today,
                units_consumed=quantity,
                units_wasted_expired=0,
            )
        )
    else:
        log.units_consumed += quantity

    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="batch.dispensed",
        entity_type="inventory_batch",
        entity_id=f"{facility_id}:{medicine_id}",
        facility_id=facility_id,
        summary=f"Dispensed {quantity} units via FEFO across {len(movements)} batch(es).",
    )
    db.commit()
    return movements


def adjust_batch(
    db: Session,
    *,
    batch_id: int,
    action: str,
    new_quantity: int | None = None,
    lot_number: str | None = None,
    expiry_date: date | None = None,
    manufacturing_date: date | None = None,
    supplier_name: str | None = None,
    notes: str = "Manual inventory adjustment",
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> InventoryBatch:
    """Adjust batch quantity, metadata, quarantine status, or write off expired stock."""
    batch = db.get(InventoryBatch, batch_id)
    if not batch:
        raise NotFoundError(f"Batch {batch_id} not found.")

    if action == "adjust_quantity":
        if new_quantity is None or new_quantity < 0:
            raise DomainValidationError("Adjusted quantity must be zero or greater.")
        if new_quantity < batch.reserved_quantity:
            raise DomainValidationError(
                f"Cannot reduce quantity below reserved quantity ({batch.reserved_quantity})."
            )
        delta = new_quantity - batch.quantity
        batch.quantity = new_quantity
        if batch.quantity == 0:
            batch.status = "depleted"
        elif batch.status == "depleted":
            batch.status = "active"
        if lot_number and lot_number.strip():
            batch.lot_number = lot_number.strip()
        if expiry_date is not None:
            if manufacturing_date and manufacturing_date >= expiry_date:
                raise DomainValidationError("Manufacturing date must precede expiry date.")
            batch.expiry_date = expiry_date
        if manufacturing_date is not None:
            if manufacturing_date >= batch.expiry_date:
                raise DomainValidationError("Manufacturing date must precede expiry date.")
            batch.manufacturing_date = manufacturing_date
        if supplier_name and supplier_name.strip():
            batch.supplier_name = supplier_name.strip()
        mv_type = "adjustment"
    elif action == "quarantine":
        if batch.reserved_quantity > 0:
            raise DomainValidationError(
                "Cannot quarantine batch with active transfer reservations."
            )
        batch.status = "quarantined"
        delta = 0
        mv_type = "adjustment"
    elif action == "reactivate":
        if batch.expiry_date <= date.today():
            raise DomainValidationError("Cannot reactivate an expired batch.")
        if batch.quantity == 0:
            raise DomainValidationError("Cannot reactivate a depleted batch.")
        batch.status = "active"
        delta = 0
        mv_type = "adjustment"
    elif action == "write_off_expired":
        if batch.reserved_quantity > 0:
            raise DomainValidationError(
                "Cannot write off batch with active transfer reservations."
            )
        delta = -batch.quantity
        batch.quantity = 0
        batch.status = "expired"
        mv_type = "expiry_writeoff"
    else:
        raise DomainValidationError(f"Unsupported batch action: {action}")

    db.add(
        InventoryMovement(
            facility_id=batch.facility_id,
            medicine_id=batch.medicine_id,
            batch_id=batch.id,
            movement_type=mv_type,
            quantity_delta=delta,
            balance_after=batch.quantity,
            notes=notes,
        )
    )
    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="stock.adjusted",
        entity_type="inventory_batch",
        entity_id=batch.id,
        facility_id=batch.facility_id,
        summary=f"Adjusted batch {batch.lot_number} ({action}, delta {delta:+d}): {notes}",
    )
    db.commit()
    db.refresh(batch)
    return batch


def delete_batch_safely(
    db: Session,
    *,
    batch_id: int,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> dict:
    """Delete a batch only if unreferenced by transfers; otherwise reject safely."""
    batch = db.get(InventoryBatch, batch_id)
    if not batch:
        raise NotFoundError(f"Batch {batch_id} not found.")

    if batch.reserved_quantity > 0:
        raise ConflictError(
            "Cannot delete batch with active reserved transfer units."
        )
    transfer_refs = (
        db.scalar(
            select(func.count())
            .select_from(TransferOrder)
            .where(TransferOrder.source_batch_id == batch_id)
        )
        or 0
    )
    if transfer_refs > 0:
        raise ConflictError(
            f"Batch {batch.lot_number} is referenced by {transfer_refs} transfer order(s). "
            "Use Quarantine or Adjust Quantity to 0 to preserve transfer audit history."
        )

    lot = batch.lot_number
    fac_id = batch.facility_id
    db.delete(batch)
    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="batch.deleted",
        entity_type="inventory_batch",
        entity_id=batch_id,
        facility_id=fac_id,
        summary=f"Deleted unreferenced inventory batch {lot}.",
    )
    db.commit()
    return {"status": "deleted", "batch_id": batch_id}


def _credit_destination_batch(
    db: Session,
    *,
    target_facility_id: int,
    source_batch: InventoryBatch,
    quantity: int,
    reference_code: str,
) -> InventoryBatch:
    """Credit transferred units to target facility preserving lot number & expiry."""
    existing = db.scalar(
        select(InventoryBatch).where(
            InventoryBatch.facility_id == target_facility_id,
            InventoryBatch.medicine_id == source_batch.medicine_id,
            InventoryBatch.lot_number == source_batch.lot_number,
            InventoryBatch.expiry_date == source_batch.expiry_date,
            InventoryBatch.status.in_(["active", "depleted"]),
        )
    )
    if existing is not None:
        existing.quantity += quantity
        existing.status = "active"
        target_batch = existing
    else:
        target_batch = InventoryBatch(
            facility_id=target_facility_id,
            medicine_id=source_batch.medicine_id,
            lot_number=source_batch.lot_number,
            quantity=quantity,
            reserved_quantity=0,
            manufacturing_date=source_batch.manufacturing_date,
            expiry_date=source_batch.expiry_date,
            received_date=date.today(),
            supplier_name=source_batch.supplier_name,
            status="active",
        )
        db.add(target_batch)
        db.flush()

    db.add(
        InventoryMovement(
            facility_id=target_facility_id,
            medicine_id=source_batch.medicine_id,
            batch_id=target_batch.id,
            movement_type="transfer_in",
            quantity_delta=quantity,
            balance_after=target_batch.quantity,
            reference_code=reference_code,
            notes=f"Transfer received from facility #{source_batch.facility_id}",
        )
    )
    return target_batch


def execute_transfer(
    db: Session,
    *,
    source_batch_id: int,
    target_facility_id: int,
    quantity: int,
    distance_km: float,
    estimated_transport_cost: float,
    estimated_value_saved: float,
    rationale: dict,
    submit_for_approval: bool = False,
    immediate_complete: bool = False,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> TransferOrder:
    """Create a transfer order: pending_approval, approved, or immediately completed."""
    if quantity <= 0:
        raise DomainValidationError("Transfer quantity must be greater than zero.")

    batch = db.get(InventoryBatch, source_batch_id)
    if not batch:
        raise NotFoundError(f"Source batch {source_batch_id} not found.")

    if batch.facility_id == target_facility_id:
        raise DomainValidationError("Source and destination facilities must differ.")

    target_facility = db.get(Facility, target_facility_id)
    if not target_facility:
        raise NotFoundError(f"Target facility {target_facility_id} not found.")

    if batch.status != "active":
        raise DomainValidationError("Cannot transfer from a non-active batch.")

    today = date.today()
    days_left = (batch.expiry_date - today).days
    if days_left <= 0:
        raise DomainValidationError("Cannot transfer an expired medicine batch.")

    medicine = db.get(Medicine, batch.medicine_id)
    assert medicine is not None
    if medicine.requires_cold_chain and not target_facility.cold_chain_capable:
        raise DomainValidationError(
            f"{target_facility.name} lacks cold-chain storage for {medicine.name}."
        )
    if days_left < medicine.min_transfer_shelf_life_days:
        raise DomainValidationError(
            f"Batch expires in {days_left} days, below minimum {medicine.min_transfer_shelf_life_days}-day transfer shelf life."
        )

    available = batch.quantity - batch.reserved_quantity
    if available < quantity:
        raise DomainValidationError(
            f"Insufficient unreserved stock in batch ({available} available, {quantity} requested)."
        )

    # Inventory managers submit for admin approval unless authorized directly
    if actor_role == "inventory_manager" and immediate_complete:
        raise DomainValidationError(
            "Inventory managers cannot bypass transfer approval."
        )
    if submit_for_approval or (actor_role == "inventory_manager" and not immediate_complete):
        initial_status = "pending_approval"
        immediate_complete = False
    elif immediate_complete:
        initial_status = "completed"
    else:
        initial_status = "approved"

    ref_code = _generate_ref("TRF")
    order = TransferOrder(
        reference_code=ref_code,
        source_facility_id=batch.facility_id,
        target_facility_id=target_facility_id,
        medicine_id=batch.medicine_id,
        source_batch_id=batch.id,
        quantity=quantity,
        status=initial_status,
        distance_km=round(distance_km, 1),
        estimated_transport_cost=round(estimated_transport_cost, 2),
        estimated_value_saved=round(estimated_value_saved, 2),
        rationale_json=json.dumps(rationale),
        completed_at=utc_now() if immediate_complete else None,
    )
    db.add(order)

    if immediate_complete:
        batch.quantity -= quantity
        if batch.quantity == 0:
            batch.status = "depleted"
        db.add(
            InventoryMovement(
                facility_id=batch.facility_id,
                medicine_id=batch.medicine_id,
                batch_id=batch.id,
                movement_type="transfer_out",
                quantity_delta=-quantity,
                balance_after=batch.quantity,
                reference_code=ref_code,
                notes=f"Transfer dispatched & delivered to facility #{target_facility_id}",
            )
        )
        _credit_destination_batch(
            db,
            target_facility_id=target_facility_id,
            source_batch=batch,
            quantity=quantity,
            reference_code=ref_code,
        )
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action="transfer.completed",
            entity_type="transfer_order",
            entity_id=ref_code,
            facility_id=batch.facility_id,
            summary=f"Executed and delivered {quantity} {medicine.unit_of_measure} of {medicine.name} to {target_facility.name}.",
        )
    else:
        batch.reserved_quantity += quantity
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action=(
                "transfer.requested"
                if initial_status == "pending_approval"
                else "transfer.approved"
            ),
            entity_type="transfer_order",
            entity_id=ref_code,
            facility_id=batch.facility_id,
            summary=(
                f"{'Requested approval for' if initial_status == 'pending_approval' else 'Approved'} transfer {ref_code} "
                f"({quantity} {medicine.unit_of_measure} of {medicine.name}) to {target_facility.name}."
            ),
        )

    db.commit()
    db.refresh(order)
    return order


def transition_transfer_status(
    db: Session,
    *,
    order_id: int,
    new_status: str,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> TransferOrder:
    """Transition transfer order status with strict state machine & inventory sync."""
    order = db.get(TransferOrder, order_id)
    if not order:
        raise NotFoundError(f"Transfer order {order_id} not found.")

    allowed: dict[str, set[str]] = {
        "pending_approval": {"approved", "rejected", "cancelled"},
        "approved": {"in_transit", "completed", "cancelled"},
        "in_transit": {"completed", "cancelled"},
        "completed": set(),
        "rejected": set(),
        "cancelled": set(),
    }
    if new_status not in allowed.get(order.status, set()):
        raise DomainValidationError(
            f"Invalid transfer transition from '{order.status}' to '{new_status}'."
        )

    if new_status in ("approved", "rejected") and order.status == "pending_approval":
        if actor_role not in ("network_admin", "hospital_admin"):
            raise DomainValidationError(
                "Only Network or Hospital Administrators can approve or reject pending transfer requests."
            )

    batch = db.get(InventoryBatch, order.source_batch_id)
    if not batch:
        raise NotFoundError(f"Source batch {order.source_batch_id} not found.")

    if new_status in ("cancelled", "rejected"):
        batch.reserved_quantity = max(0, batch.reserved_quantity - order.quantity)
        order.status = new_status
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action=f"transfer.{new_status}",
            entity_type="transfer_order",
            entity_id=order.reference_code,
            facility_id=order.source_facility_id,
            summary=f"{new_status.capitalize()} transfer {order.reference_code}; released {order.quantity} reserved units.",
        )
    elif new_status == "approved":
        order.status = "approved"
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action="transfer.approved",
            entity_type="transfer_order",
            entity_id=order.reference_code,
            facility_id=order.source_facility_id,
            summary=f"Approved transfer {order.reference_code} ({order.quantity} units reserved).",
        )
    elif new_status == "in_transit":
        order.status = "in_transit"
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action="transfer.dispatched",
            entity_type="transfer_order",
            entity_id=order.reference_code,
            facility_id=order.source_facility_id,
            summary=f"Dispatched transfer {order.reference_code} in transit.",
        )
    elif new_status == "completed":
        if batch.expiry_date <= date.today():
            raise DomainValidationError(
                "Cannot complete transfer: source batch has expired in storage."
            )
        batch.reserved_quantity = max(0, batch.reserved_quantity - order.quantity)
        if batch.quantity < order.quantity:
            raise DomainValidationError("Source batch quantity below transfer order amount.")
        batch.quantity -= order.quantity
        if batch.quantity == 0:
            batch.status = "depleted"
        db.add(
            InventoryMovement(
                facility_id=batch.facility_id,
                medicine_id=batch.medicine_id,
                batch_id=batch.id,
                movement_type="transfer_out",
                quantity_delta=-order.quantity,
                balance_after=batch.quantity,
                reference_code=order.reference_code,
                notes=f"Transfer completed to facility #{order.target_facility_id}",
            )
        )
        _credit_destination_batch(
            db,
            target_facility_id=order.target_facility_id,
            source_batch=batch,
            quantity=order.quantity,
            reference_code=order.reference_code,
        )
        order.status = "completed"
        order.completed_at = utc_now()
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action="transfer.completed",
            entity_type="transfer_order",
            entity_id=order.reference_code,
            facility_id=order.target_facility_id,
            summary=f"Completed delivery of transfer {order.reference_code} ({order.quantity} units).",
        )

    db.commit()
    db.refresh(order)
    return order


def create_procurement_order(
    db: Session,
    *,
    facility_id: int,
    medicine_id: int,
    quantity: int,
    supplier_name: str,
    lead_time_days: int,
    urgency: str,
    rationale: dict,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> ProcurementOrder:
    """Create a validated external supplier purchase order."""
    if quantity <= 0:
        raise DomainValidationError("Procurement quantity must be greater than zero.")
    if lead_time_days <= 0:
        raise DomainValidationError("Lead time must be at least 1 day.")

    facility = db.get(Facility, facility_id)
    if not facility:
        raise NotFoundError(f"Facility {facility_id} not found.")

    medicine = db.get(Medicine, medicine_id)
    if not medicine:
        raise NotFoundError(f"Medicine {medicine_id} not found.")

    if medicine.requires_cold_chain and not facility.cold_chain_capable:
        raise DomainValidationError(
            f"{facility.name} lacks cold-chain storage required for {medicine.name}."
        )

    po = ProcurementOrder(
        po_number=_generate_ref("PO"),
        facility_id=facility_id,
        medicine_id=medicine_id,
        quantity=quantity,
        unit_cost=medicine.unit_cost,
        total_cost=round(quantity * medicine.unit_cost, 2),
        supplier_name=supplier_name.strip() or medicine.default_supplier,
        lead_time_days=lead_time_days,
        expected_delivery_date=date.today() + timedelta(days=lead_time_days),
        urgency=urgency,
        status="ordered",
        rationale_json=json.dumps(rationale),
    )
    db.add(po)
    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="procurement.created",
        entity_type="procurement_order",
        entity_id=po.po_number,
        facility_id=facility_id,
        summary=f"Created {urgency} PO {po.po_number} for {quantity} {medicine.unit_of_measure} of {medicine.name} at {facility.name}.",
    )
    db.commit()
    db.refresh(po)
    return po


def transition_procurement_status(
    db: Session,
    *,
    po_id: int,
    new_status: str,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> ProcurementOrder:
    """Receive or cancel an external procurement order."""
    po = db.get(ProcurementOrder, po_id)
    if not po:
        raise NotFoundError(f"Procurement order {po_id} not found.")

    if po.status != "ordered":
        raise DomainValidationError(
            f"Cannot transition procurement order from '{po.status}' to '{new_status}'."
        )

    if new_status == "cancelled":
        po.status = "cancelled"
        record_audit(
            db,
            actor_username=actor_username,
            actor_role=actor_role,
            action="procurement.cancelled",
            entity_type="procurement_order",
            entity_id=po.po_number,
            facility_id=po.facility_id,
            summary=f"Cancelled purchase order {po.po_number}.",
        )
        db.commit()
        db.refresh(po)
        return po

    if new_status != "received":
        raise DomainValidationError(f"Invalid procurement status '{new_status}'.")

    medicine = db.get(Medicine, po.medicine_id)
    shelf_days = 180 if (medicine and medicine.requires_cold_chain) else 365
    today = date.today()
    lot_code = f"LOT-{po.po_number[-6:]}"

    batch = InventoryBatch(
        facility_id=po.facility_id,
        medicine_id=po.medicine_id,
        lot_number=lot_code,
        quantity=po.quantity,
        reserved_quantity=0,
        manufacturing_date=today - timedelta(days=30),
        expiry_date=today + timedelta(days=shelf_days),
        received_date=today,
        supplier_name=po.supplier_name,
        status="active",
    )
    db.add(batch)
    db.flush()

    db.add(
        InventoryMovement(
            facility_id=po.facility_id,
            medicine_id=po.medicine_id,
            batch_id=batch.id,
            movement_type="receipt",
            quantity_delta=po.quantity,
            balance_after=po.quantity,
            reference_code=po.po_number,
            notes=f"Procurement order {po.po_number} received from {po.supplier_name}",
        )
    )
    po.status = "received"
    po.received_at = utc_now()
    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="procurement.received",
        entity_type="procurement_order",
        entity_id=po.po_number,
        facility_id=po.facility_id,
        summary=f"Received PO {po.po_number} ({po.quantity} units) into Lot {lot_code}.",
    )
    db.commit()
    db.refresh(po)
    return po


def preview_csv_import(
    db: Session,
    *,
    csv_text: str,
    restricted_facility_id: int | None = None,
) -> dict:
    """Validate CSV inventory rows for bulk import without modifying the database."""
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    required_cols = {"facility_code", "medicine_sku", "lot_number", "quantity", "expiry_date"}
    if not reader.fieldnames:
        raise DomainValidationError("CSV file is empty or missing a header row.")

    headers = {h.strip().lower() for h in reader.fieldnames if h}
    missing = required_cols - headers
    if missing:
        raise DomainValidationError(
            f"Missing required CSV columns: {', '.join(sorted(missing))}."
        )

    facilities_by_code = {f.code.upper(): f for f in db.scalars(select(Facility))}
    medicines_by_sku = {m.sku.upper(): m for m in db.scalars(select(Medicine))}
    existing_lots = {
        (b.facility_id, b.medicine_id, b.lot_number.upper())
        for b in db.scalars(select(InventoryBatch).where(InventoryBatch.quantity > 0))
    }

    today = date.today()
    seen_csv_lots: set[tuple[int, int, str]] = set()
    rows: list[dict] = []
    valid_count = 0
    error_count = 0

    for idx, raw in enumerate(reader, start=2):
        if idx - 1 > 2000:
            raise DomainValidationError("CSV import exceeds the 2,000-row safety limit.")
        norm = {k.strip().lower(): (v or "").strip() for k, v in raw.items() if k}
        errors: list[str] = []

        fac_code = norm.get("facility_code", "").upper()
        sku = norm.get("medicine_sku", "").upper()
        lot = norm.get("lot_number", "")
        qty_raw = norm.get("quantity", "")
        exp_raw = norm.get("expiry_date", "")
        mfg_raw = norm.get("manufacturing_date", "")
        supplier = norm.get("supplier_name", "")

        fac = facilities_by_code.get(fac_code)
        if not fac:
            errors.append(f"Unknown facility_code '{fac_code}'")
        elif restricted_facility_id is not None and fac.id != restricted_facility_id:
            errors.append(f"Not authorized for facility '{fac_code}'")

        med = medicines_by_sku.get(sku)
        if not med:
            errors.append(f"Unknown medicine_sku '{sku}'")
        elif med.is_archived:
            errors.append(f"Medicine '{sku}' is archived")

        if fac and med and med.requires_cold_chain and not fac.cold_chain_capable:
            errors.append(f"{fac.name} lacks cold-chain storage for {med.name}")

        if len(lot) < 2:
            errors.append("lot_number must be at least 2 characters")

        qty = 0
        try:
            qty = int(qty_raw)
            if qty <= 0:
                errors.append("quantity must be > 0")
        except ValueError:
            errors.append(f"Invalid integer quantity '{qty_raw}'")

        exp_date: date | None = None
        try:
            exp_date = date.fromisoformat(exp_raw)
            if exp_date <= today:
                errors.append(f"expiry_date {exp_raw} is already expired")
        except ValueError:
            errors.append(f"Invalid ISO expiry_date '{exp_raw}' (expected YYYY-MM-DD)")

        mfg_date: date | None = None
        if mfg_raw:
            try:
                mfg_date = date.fromisoformat(mfg_raw)
                if exp_date and mfg_date >= exp_date:
                    errors.append("manufacturing_date must precede expiry_date")
            except ValueError:
                errors.append(f"Invalid ISO manufacturing_date '{mfg_raw}'")

        if fac and med and lot:
            lot_key = (fac.id, med.id, lot.upper())
            if lot_key in seen_csv_lots:
                errors.append(f"Duplicate lot '{lot}' in CSV")
            elif lot_key in existing_lots:
                errors.append(f"Lot '{lot}' already exists in active facility stock")
            seen_csv_lots.add(lot_key)

        is_valid = len(errors) == 0
        if is_valid:
            valid_count += 1
        else:
            error_count += 1

        rows.append(
            {
                "row_number": idx,
                "valid": is_valid,
                "errors": errors,
                "facility_id": fac.id if fac else None,
                "facility_code": fac_code,
                "facility_name": fac.name if fac else fac_code,
                "medicine_id": med.id if med else None,
                "medicine_sku": sku,
                "medicine_name": med.name if med else sku,
                "lot_number": lot,
                "quantity": qty,
                "manufacturing_date": mfg_date.isoformat() if mfg_date else None,
                "expiry_date": exp_date.isoformat() if exp_date else exp_raw,
                "supplier_name": supplier or (med.default_supplier if med else ""),
            }
        )

    return {
        "total_rows": len(rows),
        "valid_rows": valid_count,
        "error_rows": error_count,
        "rows": rows,
    }


def commit_csv_import(
    db: Session,
    *,
    csv_text: str,
    restricted_facility_id: int | None = None,
    actor_username: str = "system",
    actor_role: str = "network_admin",
) -> dict:
    """Validate and atomically commit valid CSV batch rows into SQLite."""
    preview = preview_csv_import(
        db, csv_text=csv_text, restricted_facility_id=restricted_facility_id
    )
    if preview["error_rows"] > 0 or preview["valid_rows"] == 0:
        raise DomainValidationError(
            f"Import aborted: {preview['error_rows']} invalid row(s) detected."
        )

    created_ids: list[int] = []
    for row in preview["rows"]:
        batch = InventoryBatch(
            facility_id=row["facility_id"],
            medicine_id=row["medicine_id"],
            lot_number=row["lot_number"],
            quantity=row["quantity"],
            reserved_quantity=0,
            manufacturing_date=(
                date.fromisoformat(row["manufacturing_date"])
                if row["manufacturing_date"]
                else None
            ),
            expiry_date=date.fromisoformat(row["expiry_date"]),
            received_date=date.today(),
            supplier_name=row["supplier_name"],
            status="active",
        )
        db.add(batch)
        db.flush()
        created_ids.append(batch.id)
        db.add(
            InventoryMovement(
                facility_id=batch.facility_id,
                medicine_id=batch.medicine_id,
                batch_id=batch.id,
                movement_type="receipt",
                quantity_delta=batch.quantity,
                balance_after=batch.quantity,
                reference_code="CSV-IMPORT",
                notes=f"Bulk CSV import (Lot {batch.lot_number})",
            )
        )

    record_audit(
        db,
        actor_username=actor_username,
        actor_role=actor_role,
        action="inventory.csv_imported",
        entity_type="inventory_batch",
        entity_id=f"{len(created_ids)} batches",
        facility_id=restricted_facility_id,
        summary=f"Imported {len(created_ids)} validated medicine batches via CSV.",
    )
    db.commit()
    return {"imported_count": len(created_ids), "batch_ids": created_ids}
