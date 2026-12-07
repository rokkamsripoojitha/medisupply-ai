"""SQLAlchemy ORM models for MediSupply AI."""

from datetime import date, datetime, timezone
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utc_now() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class Facility(Base):
    """Healthcare facility node in the supply network."""

    __tablename__ = "facilities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    facility_type: Mapped[str] = mapped_column(String(48), nullable=False)
    region: Mapped[str] = mapped_column(String(80), nullable=False)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    storage_capacity_units: Mapped[int] = mapped_column(Integer, nullable=False)
    cold_chain_capable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    batches: Mapped[list["InventoryBatch"]] = relationship(
        back_populates="facility", cascade="all, delete-orphan"
    )
    policies: Mapped[list["FacilityMedicinePolicy"]] = relationship(
        back_populates="facility", cascade="all, delete-orphan"
    )


class UserAccount(Base):
    """Role-based user account with salted PBKDF2 password hash."""

    __tablename__ = "user_accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(160), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    facility_id: Mapped[int | None] = mapped_column(
        ForeignKey("facilities.id", ondelete="SET NULL"), nullable=True, index=True
    )
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Medicine(Base):
    """Medicine catalog item with clinical details, criticality, and storage rules."""

    __tablename__ = "medicines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sku: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    generic_name: Mapped[str] = mapped_column(String(160), nullable=False)
    category: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    strength: Mapped[str] = mapped_column(String(64), nullable=False, default="Standard")
    dosage_form: Mapped[str] = mapped_column(String(64), nullable=False, default="Unit")
    manufacturer: Mapped[str] = mapped_column(
        String(120), nullable=False, default="Certified Pharma Mfg."
    )
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    storage_requirements: Mapped[str] = mapped_column(
        String(160), nullable=False, default="Controlled room temperature (15-25C)"
    )
    unit_of_measure: Mapped[str] = mapped_column(String(32), nullable=False)
    unit_cost: Mapped[float] = mapped_column(Float, nullable=False)
    criticality: Mapped[str] = mapped_column(String(24), nullable=False)
    requires_cold_chain: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    default_lead_time_days: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    min_transfer_shelf_life_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=14
    )
    default_supplier: Mapped[str] = mapped_column(String(120), nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    batches: Mapped[list["InventoryBatch"]] = relationship(
        back_populates="medicine", cascade="all, delete-orphan"
    )
    policies: Mapped[list["FacilityMedicinePolicy"]] = relationship(
        back_populates="medicine", cascade="all, delete-orphan"
    )


class InventoryBatch(Base):
    """Lot-level medicine inventory held at a healthcare facility."""

    __tablename__ = "inventory_batches"
    __table_args__ = (
        CheckConstraint("quantity >= 0", name="ck_batch_quantity_non_negative"),
        CheckConstraint(
            "reserved_quantity >= 0", name="ck_batch_reserved_non_negative"
        ),
        CheckConstraint(
            "reserved_quantity <= quantity",
            name="ck_batch_reserved_lte_quantity",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    facility_id: Mapped[int] = mapped_column(
        ForeignKey("facilities.id", ondelete="CASCADE"), nullable=False, index=True
    )
    medicine_id: Mapped[int] = mapped_column(
        ForeignKey("medicines.id", ondelete="CASCADE"), nullable=False, index=True
    )
    lot_number: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    reserved_quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    manufacturing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    expiry_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    received_date: Mapped[date] = mapped_column(Date, nullable=False)
    supplier_name: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    facility: Mapped["Facility"] = relationship(back_populates="batches")
    medicine: Mapped["Medicine"] = relationship(back_populates="batches")


class FacilityMedicinePolicy(Base):
    """Stocking and lead-time parameters for a facility-medicine pair."""

    __tablename__ = "facility_medicine_policies"
    __table_args__ = (
        UniqueConstraint(
            "facility_id", "medicine_id", name="uq_policy_facility_medicine"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    facility_id: Mapped[int] = mapped_column(
        ForeignKey("facilities.id", ondelete="CASCADE"), nullable=False, index=True
    )
    medicine_id: Mapped[int] = mapped_column(
        ForeignKey("medicines.id", ondelete="CASCADE"), nullable=False, index=True
    )
    baseline_daily_demand: Mapped[float] = mapped_column(Float, nullable=False)
    lead_time_days: Mapped[int] = mapped_column(Integer, nullable=False)
    safety_stock_days: Mapped[int] = mapped_column(Integer, nullable=False)
    minimum_stock_units: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    review_period_days: Mapped[int] = mapped_column(Integer, nullable=False, default=21)
    preferred_supplier: Mapped[str] = mapped_column(String(120), nullable=False)

    facility: Mapped["Facility"] = relationship(back_populates="policies")
    medicine: Mapped["Medicine"] = relationship(back_populates="policies")


class ConsumptionLog(Base):
    """Historical daily dispensing record for demand forecasting."""

    __tablename__ = "consumption_logs"
    __table_args__ = (
        UniqueConstraint(
            "facility_id",
            "medicine_id",
            "log_date",
            name="uq_consumption_facility_medicine_date",
        ),
        CheckConstraint("units_consumed >= 0", name="ck_consumed_non_negative"),
        CheckConstraint("units_wasted_expired >= 0", name="ck_wasted_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    facility_id: Mapped[int] = mapped_column(
        ForeignKey("facilities.id", ondelete="CASCADE"), nullable=False, index=True
    )
    medicine_id: Mapped[int] = mapped_column(
        ForeignKey("medicines.id", ondelete="CASCADE"), nullable=False, index=True
    )
    log_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    units_consumed: Mapped[int] = mapped_column(Integer, nullable=False)
    units_wasted_expired: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class TransferOrder(Base):
    """Inter-facility medicine redistribution order."""

    __tablename__ = "transfer_orders"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_transfer_quantity_positive"),
        CheckConstraint(
            "source_facility_id != target_facility_id",
            name="ck_transfer_distinct_facilities",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    reference_code: Mapped[str] = mapped_column(
        String(40), unique=True, nullable=False, index=True
    )
    source_facility_id: Mapped[int] = mapped_column(
        ForeignKey("facilities.id"), nullable=False, index=True
    )
    target_facility_id: Mapped[int] = mapped_column(
        ForeignKey("facilities.id"), nullable=False, index=True
    )
    medicine_id: Mapped[int] = mapped_column(
        ForeignKey("medicines.id"), nullable=False, index=True
    )
    source_batch_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_batches.id"), nullable=False
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="approved")
    distance_km: Mapped[float] = mapped_column(Float, nullable=False)
    estimated_transport_cost: Mapped[float] = mapped_column(Float, nullable=False)
    estimated_value_saved: Mapped[float] = mapped_column(Float, nullable=False)
    rationale_json: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class DismissedRecommendation(Base):
    """Tracks dismissed redistribution recommendations so they are not repeatedly surfaced."""

    __tablename__ = "dismissed_recommendations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recommendation_key: Mapped[str] = mapped_column(
        String(80), unique=True, nullable=False, index=True
    )
    reason: Mapped[str] = mapped_column(String(255), nullable=False)
    dismissed_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class ProcurementOrder(Base):
    """Purchase order placed with an external pharmaceutical supplier."""

    __tablename__ = "procurement_orders"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_po_quantity_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    po_number: Mapped[str] = mapped_column(
        String(40), unique=True, nullable=False, index=True
    )
    facility_id: Mapped[int] = mapped_column(
        ForeignKey("facilities.id"), nullable=False, index=True
    )
    medicine_id: Mapped[int] = mapped_column(
        ForeignKey("medicines.id"), nullable=False, index=True
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_cost: Mapped[float] = mapped_column(Float, nullable=False)
    total_cost: Mapped[float] = mapped_column(Float, nullable=False)
    supplier_name: Mapped[str] = mapped_column(String(120), nullable=False)
    lead_time_days: Mapped[int] = mapped_column(Integer, nullable=False)
    expected_delivery_date: Mapped[date] = mapped_column(Date, nullable=False)
    urgency: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="ordered")
    rationale_json: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    received_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class InventoryMovement(Base):
    """Immutable audit log of all inventory balance changes."""

    __tablename__ = "inventory_movements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    facility_id: Mapped[int] = mapped_column(
        ForeignKey("facilities.id"), nullable=False, index=True
    )
    medicine_id: Mapped[int] = mapped_column(
        ForeignKey("medicines.id"), nullable=False, index=True
    )
    batch_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_batches.id", ondelete="SET NULL"), nullable=True
    )
    movement_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    quantity_delta: Mapped[int] = mapped_column(Integer, nullable=False)
    balance_after: Mapped[int] = mapped_column(Integer, nullable=False)
    reference_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notes: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class AuditLog(Base):
    """System-wide governance audit log recording user actions and mutations."""

    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor_username: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(48), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False)
    facility_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    summary: Mapped[str] = mapped_column(String(255), nullable=False)
    details_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class AlertAcknowledgement(Base):
    """Deduplicated alert read-state tracker."""

    __tablename__ = "alert_acknowledgements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    alert_key: Mapped[str] = mapped_column(String(120), unique=True, nullable=False, index=True)
    acknowledged_by: Mapped[str] = mapped_column(String(64), nullable=False)
    acknowledged_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now
    )
