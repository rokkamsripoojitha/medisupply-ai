"""Pydantic v2 request/response validation schemas for MediSupply AI."""

from datetime import date
import re
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _strip_required(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Field cannot be blank or whitespace only.")
    return cleaned


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=2, max_length=160)
    password: str = Field(min_length=4, max_length=128)

    @field_validator("identifier")
    @classmethod
    def _clean_identifier(cls, v: str) -> str:
        return _strip_required(v)


class MedicineCreateRequest(BaseModel):
    sku: str = Field(min_length=3, max_length=32)
    name: str = Field(min_length=2, max_length=160)
    generic_name: str = Field(min_length=2, max_length=160)
    category: str = Field(min_length=2, max_length=80)
    strength: str = Field(default="Standard", min_length=1, max_length=64)
    dosage_form: str = Field(default="Unit", min_length=1, max_length=64)
    manufacturer: str = Field(default="Certified Pharma Mfg.", min_length=2, max_length=120)
    description: str = Field(default="", max_length=600)
    storage_requirements: str = Field(
        default="Controlled room temperature (15-25C)", max_length=160
    )
    unit_of_measure: str = Field(min_length=1, max_length=32)
    unit_cost: float = Field(gt=0, le=100_000)
    criticality: Literal["critical", "high", "standard"] = "high"
    requires_cold_chain: bool = False
    default_lead_time_days: int = Field(default=5, ge=1, le=90)
    min_transfer_shelf_life_days: int = Field(default=14, ge=1, le=365)
    default_supplier: str = Field(min_length=2, max_length=120)

    @field_validator("sku", "name", "generic_name", "category", "unit_of_measure", "default_supplier")
    @classmethod
    def _clean_fields(cls, v: str) -> str:
        cleaned = _strip_required(v)
        if len(cleaned) < 2 and len(v) >= 2:
            raise ValueError("Value must contain at least 2 non-whitespace characters.")
        return cleaned


class MedicineUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    generic_name: str | None = Field(default=None, min_length=2, max_length=160)
    category: str | None = Field(default=None, min_length=2, max_length=80)
    strength: str | None = Field(default=None, min_length=1, max_length=64)
    dosage_form: str | None = Field(default=None, min_length=1, max_length=64)
    manufacturer: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=600)
    storage_requirements: str | None = Field(default=None, max_length=160)
    unit_of_measure: str | None = Field(default=None, min_length=1, max_length=32)
    unit_cost: float | None = Field(default=None, gt=0, le=100_000)
    criticality: Literal["critical", "high", "standard"] | None = None
    requires_cold_chain: bool | None = None
    default_lead_time_days: int | None = Field(default=None, ge=1, le=90)
    min_transfer_shelf_life_days: int | None = Field(default=None, ge=1, le=365)
    default_supplier: str | None = Field(default=None, min_length=2, max_length=120)
    is_archived: bool | None = None


class PolicyUpdateRequest(BaseModel):
    baseline_daily_demand: float | None = Field(default=None, gt=0, le=100_000)
    lead_time_days: int | None = Field(default=None, ge=1, le=90)
    safety_stock_days: int | None = Field(default=None, ge=1, le=90)
    minimum_stock_units: int | None = Field(default=None, ge=0, le=1_000_000)
    preferred_supplier: str | None = Field(default=None, min_length=2, max_length=120)


class BatchCreateRequest(BaseModel):
    facility_id: int = Field(gt=0)
    medicine_id: int = Field(gt=0)
    lot_number: str = Field(min_length=2, max_length=64)
    quantity: int = Field(gt=0, le=1_000_000)
    manufacturing_date: date | None = None
    expiry_date: date
    supplier_name: str = Field(default="", max_length=120)
    notes: str = Field(default="Manual batch receipt", max_length=255)

    @field_validator("lot_number")
    @classmethod
    def _clean_lot(cls, v: str) -> str:
        cleaned = _strip_required(v)
        if len(cleaned) < 2:
            raise ValueError("lot_number must be at least 2 non-whitespace characters.")
        return cleaned


class DispenseRequest(BaseModel):
    facility_id: int = Field(gt=0)
    medicine_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=500_000)
    notes: str = Field(default="Clinical dispensing (FEFO)", max_length=255)


class BatchAdjustRequest(BaseModel):
    action: Literal["adjust_quantity", "quarantine", "reactivate", "write_off_expired"]
    new_quantity: int | None = Field(default=None, ge=0, le=1_000_000)
    lot_number: str | None = Field(default=None, min_length=2, max_length=64)
    expiry_date: date | None = None
    manufacturing_date: date | None = None
    supplier_name: str | None = Field(default=None, max_length=120)
    notes: str = Field(min_length=2, max_length=255)


class CsvImportRequest(BaseModel):
    csv_text: str = Field(min_length=5, max_length=500_000)


class TransferPreviewRequest(BaseModel):
    source_batch_id: int = Field(gt=0)
    target_facility_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=500_000)


class TransferExecuteRequest(BaseModel):
    source_batch_id: int = Field(gt=0)
    target_facility_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=500_000)
    submit_for_approval: bool = Field(default=False)
    immediate_complete: bool = Field(default=False)
    rationale: dict[str, Any] | None = None


class TransferDismissRequest(BaseModel):
    recommendation_id: str = Field(min_length=3, max_length=80)
    reason: str = Field(default="Reviewed and deferred", min_length=2, max_length=255)


class TransferStatusRequest(BaseModel):
    status: Literal["approved", "in_transit", "completed", "rejected", "cancelled"]


class FacilityUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    region: str | None = Field(default=None, min_length=2, max_length=80)
    storage_capacity_units: int | None = Field(default=None, gt=0, le=5_000_000)
    cold_chain_capable: bool | None = None


class UserCreateRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    email: str = Field(min_length=5, max_length=160)
    full_name: str = Field(min_length=2, max_length=160)
    role: Literal["network_admin", "hospital_admin", "inventory_manager", "viewer"]
    facility_id: int | None = Field(default=None, gt=0)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("username", "full_name")
    @classmethod
    def _clean_user_strings(cls, v: str) -> str:
        return _strip_required(v)

    @field_validator("email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        cleaned = _strip_required(v).lower()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Invalid email address format.")
        return cleaned


class UserUpdateRequest(BaseModel):
    role: Literal["network_admin", "hospital_admin", "inventory_manager", "viewer"] | None = None
    facility_id: int | None = Field(default=None, gt=0)
    is_active: bool | None = None


class ProcurementCreateRequest(BaseModel):
    facility_id: int = Field(gt=0)
    medicine_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=1_000_000)
    supplier_name: str = Field(default="", max_length=120)
    lead_time_days: int = Field(default=5, ge=1, le=90)
    urgency: Literal["emergency", "urgent", "routine"] = "urgent"
    rationale: dict[str, Any] | None = None


class ProcurementStatusRequest(BaseModel):
    status: Literal["received", "cancelled"]


class SimulationRequest(BaseModel):
    demand_multiplier: float = Field(default=1.0, ge=0.25, le=4.0)
    lead_time_delta_days: int = Field(default=0, ge=-5, le=30)
    disrupted_facility_id: int | None = Field(default=None, gt=0)
    stock_reduction_pct: float = Field(default=0.0, ge=0.0, le=100.0)
    category: str | None = Field(default=None, max_length=80)
    medicine_id: int | None = Field(default=None, gt=0)
    horizon_days: int = Field(default=30, ge=7, le=90)
    enable_redistribution: bool = Field(default=True)


class AssistantChatRequest(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    context_medicine_id: int | None = Field(default=None, gt=0)
    context_facility_id: int | None = Field(default=None, gt=0)
