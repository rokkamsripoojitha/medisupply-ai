"""Deterministic, realistic simulated healthcare supply-chain data seeder.

Uses strictly simulated facility, user, and pharmaceutical inventory data; zero
real patient or clinical health records are ever stored or generated.
"""

from datetime import date, timedelta
import json
import random
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import (
    AlertAcknowledgement,
    AuditLog,
    ConsumptionLog,
    DismissedRecommendation,
    Facility,
    FacilityMedicinePolicy,
    InventoryBatch,
    InventoryMovement,
    Medicine,
    ProcurementOrder,
    TransferOrder,
    UserAccount,
    utc_now,
)
from app.security import hash_password


FACILITIES_DATA = [
    {
        "code": "FAC-HUB-01",
        "name": "Metro Central Medical Center",
        "facility_type": "hub_hospital",
        "region": "Central Metro",
        "latitude": 37.7749,
        "longitude": -122.4194,
        "storage_capacity_units": 50000,
        "cold_chain_capable": True,
    },
    {
        "code": "FAC-REG-02",
        "name": "North Valley General Hospital",
        "facility_type": "regional_hospital",
        "region": "North District",
        "latitude": 38.4404,
        "longitude": -122.7141,
        "storage_capacity_units": 28000,
        "cold_chain_capable": True,
    },
    {
        "code": "FAC-REG-03",
        "name": "Eastbay Trauma & Specialty",
        "facility_type": "regional_hospital",
        "region": "East Valley",
        "latitude": 37.8044,
        "longitude": -122.2712,
        "storage_capacity_units": 32000,
        "cold_chain_capable": True,
    },
    {
        "code": "FAC-COM-04",
        "name": "Southside Community Clinic",
        "facility_type": "community_clinic",
        "region": "South Metro",
        "latitude": 37.3382,
        "longitude": -121.8863,
        "storage_capacity_units": 12000,
        "cold_chain_capable": True,
    },
    {
        "code": "FAC-RUR-05",
        "name": "Sierra Foothills Rural Health",
        "facility_type": "rural_health_center",
        "region": "Sierra Foothills",
        "latitude": 38.9072,
        "longitude": -121.0730,
        "storage_capacity_units": 6500,
        "cold_chain_capable": False,
    },
    {
        "code": "FAC-COM-06",
        "name": "Coastline Urgent Care",
        "facility_type": "community_clinic",
        "region": "West Coast",
        "latitude": 36.9741,
        "longitude": -122.0308,
        "storage_capacity_units": 10000,
        "cold_chain_capable": True,
    },
]

MEDICINES_DATA = [
    {
        "sku": "MED-EPI-01",
        "name": "Epinephrine Auto-Injector 0.3mg",
        "generic_name": "Epinephrine",
        "category": "Emergency & Critical Care",
        "strength": "0.3mg / 0.3mL",
        "dosage_form": "Auto-Injector",
        "manufacturer": "Apex Critical Pharma",
        "unit_of_measure": "doses",
        "unit_cost": 92.50,
        "criticality": "critical",
        "requires_cold_chain": False,
        "default_lead_time_days": 4,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "MedCore Emergency Supply",
    },
    {
        "sku": "MED-AMX-02",
        "name": "Amoxicillin 500mg Capsules",
        "generic_name": "Amoxicillin",
        "category": "Antibiotics",
        "strength": "500mg",
        "dosage_form": "Oral Capsules",
        "manufacturer": "NovaGen Pharmaceuticals",
        "unit_of_measure": "capsules",
        "unit_cost": 0.85,
        "criticality": "high",
        "requires_cold_chain": False,
        "default_lead_time_days": 5,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "Pacific Pharma Logistics",
    },
    {
        "sku": "MED-CEFT-03",
        "name": "Ceftriaxone 1g IV Vials",
        "generic_name": "Ceftriaxone Sodium",
        "category": "Antibiotics",
        "strength": "1g",
        "dosage_form": "IV Powder Vial",
        "manufacturer": "BioShield Labs",
        "unit_of_measure": "vials",
        "unit_cost": 14.20,
        "criticality": "critical",
        "requires_cold_chain": False,
        "default_lead_time_days": 6,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "BioShield Therapeutics",
    },
    {
        "sku": "MED-INS-04",
        "name": "Insulin Glargine 100U/mL Pens",
        "generic_name": "Insulin Glargine",
        "category": "Diabetes & Endocrine",
        "strength": "100 Units/mL",
        "dosage_form": "Pre-filled Pen",
        "manufacturer": "ColdLine Biologics Mfg.",
        "unit_of_measure": "pens",
        "unit_cost": 46.00,
        "criticality": "critical",
        "requires_cold_chain": True,
        "default_lead_time_days": 5,
        "min_transfer_shelf_life_days": 10,
        "default_supplier": "ColdLine Biologics",
    },
    {
        "sku": "MED-ALB-05",
        "name": "Albuterol Sulfate Inhaler 90mcg",
        "generic_name": "Albuterol Sulfate",
        "category": "Respiratory",
        "strength": "90mcg / actuation",
        "dosage_form": "Metered Inhaler",
        "manufacturer": "AeroMed Labs",
        "unit_of_measure": "inhalers",
        "unit_cost": 28.50,
        "criticality": "high",
        "requires_cold_chain": False,
        "default_lead_time_days": 4,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "AeroMed Distribution",
    },
    {
        "sku": "MED-HEP-06",
        "name": "Heparin Sodium 5000U/mL Vials",
        "generic_name": "Heparin Sodium",
        "category": "Cardiovascular",
        "strength": "5000 Units/mL",
        "dosage_form": "Injectable Vial",
        "manufacturer": "BioShield Labs",
        "unit_of_measure": "vials",
        "unit_cost": 19.75,
        "criticality": "critical",
        "requires_cold_chain": False,
        "default_lead_time_days": 6,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "BioShield Therapeutics",
    },
    {
        "sku": "MED-ATR-07",
        "name": "Atorvastatin 20mg Tablets",
        "generic_name": "Atorvastatin Calcium",
        "category": "Cardiovascular",
        "strength": "20mg",
        "dosage_form": "Film-Coated Tablet",
        "manufacturer": "NovaGen Pharmaceuticals",
        "unit_of_measure": "tablets",
        "unit_cost": 0.45,
        "criticality": "standard",
        "requires_cold_chain": False,
        "default_lead_time_days": 7,
        "min_transfer_shelf_life_days": 14,
        "default_supplier": "Pacific Pharma Logistics",
    },
    {
        "sku": "MED-MOR-08",
        "name": "Morphine Sulfate 10mg/mL Ampoules",
        "generic_name": "Morphine Sulfate",
        "category": "Analgesics",
        "strength": "10mg/mL",
        "dosage_form": "Glass Ampoule",
        "manufacturer": "Apex Critical Pharma",
        "unit_of_measure": "ampoules",
        "unit_cost": 16.80,
        "criticality": "critical",
        "requires_cold_chain": False,
        "default_lead_time_days": 5,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "MedCore Emergency Supply",
    },
    {
        "sku": "MED-NAL-09",
        "name": "Naloxone Nasal Spray 4mg",
        "generic_name": "Naloxone HCl",
        "category": "Emergency & Critical Care",
        "strength": "4mg / 0.1mL",
        "dosage_form": "Nasal Spray",
        "manufacturer": "Apex Critical Pharma",
        "unit_of_measure": "doses",
        "unit_cost": 38.00,
        "criticality": "critical",
        "requires_cold_chain": False,
        "default_lead_time_days": 3,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "MedCore Emergency Supply",
    },
    {
        "sku": "MED-INF-10",
        "name": "Quadrivalent Influenza Vaccine",
        "generic_name": "Influenza Virus Vaccine",
        "category": "Vaccines & Biologics",
        "strength": "0.5mL Pre-filled",
        "dosage_form": "Syringe Dose",
        "manufacturer": "ColdLine Biologics Mfg.",
        "unit_of_measure": "doses",
        "unit_cost": 24.00,
        "criticality": "high",
        "requires_cold_chain": True,
        "default_lead_time_days": 7,
        "min_transfer_shelf_life_days": 10,
        "default_supplier": "ColdLine Biologics",
    },
    {
        "sku": "MED-MET-11",
        "name": "Metformin HCl 500mg Tablets",
        "generic_name": "Metformin Hydrochloride",
        "category": "Diabetes & Endocrine",
        "strength": "500mg",
        "dosage_form": "Oral Tablet",
        "manufacturer": "NovaGen Pharmaceuticals",
        "unit_of_measure": "tablets",
        "unit_cost": 0.25,
        "criticality": "standard",
        "requires_cold_chain": False,
        "default_lead_time_days": 7,
        "min_transfer_shelf_life_days": 14,
        "default_supplier": "Pacific Pharma Logistics",
    },
    {
        "sku": "MED-AZI-12",
        "name": "Azithromycin 250mg Dose Packs",
        "generic_name": "Azithromycin",
        "category": "Antibiotics",
        "strength": "250mg",
        "dosage_form": "Blister Pack",
        "manufacturer": "AeroMed Labs",
        "unit_of_measure": "packs",
        "unit_cost": 11.40,
        "criticality": "high",
        "requires_cold_chain": False,
        "default_lead_time_days": 5,
        "min_transfer_shelf_life_days": 7,
        "default_supplier": "AeroMed Distribution",
    },
]


CURATED_BATCHES: dict[tuple[str, str], list[tuple[int, int, str]]] = {
    ("FAC-HUB-01", "MED-CEFT-03"): [(240, 21, "active"), (480, 190, "active")],
    ("FAC-HUB-01", "MED-ALB-05"): [(190, 24, "active"), (320, 240, "active")],
    ("FAC-HUB-01", "MED-EPI-01"): [(145, 26, "active"), (220, 210, "active")],
    ("FAC-HUB-01", "MED-AMX-02"): [(1400, 18, "active"), (3600, 310, "active")],
    ("FAC-HUB-01", "MED-NAL-09"): [(160, 48, "active"), (260, 290, "active")],
    ("FAC-HUB-01", "MED-MOR-08"): [(18, -4, "expired"), (310, 180, "active")],
    ("FAC-REG-02", "MED-CEFT-03"): [(32, 110, "active")],
    ("FAC-REG-02", "MED-ALB-05"): [(24, 95, "active")],
    ("FAC-REG-02", "MED-AZI-12"): [(35, 85, "active")],
    ("FAC-REG-02", "MED-INS-04"): [(48, 120, "active")],
    ("FAC-REG-02", "MED-HEP-06"): [(160, 27, "active"), (140, 210, "active")],
    ("FAC-REG-03", "MED-INS-04"): [(185, 22, "active"), (240, 175, "active")],
    ("FAC-REG-03", "MED-INF-10"): [(260, 25, "active"), (300, 150, "active")],
    ("FAC-REG-03", "MED-EPI-01"): [(16, 130, "active")],
    ("FAC-REG-03", "MED-HEP-06"): [(210, 42, "active"), (280, 220, "active")],
    ("FAC-REG-03", "MED-AZI-12"): [(220, 5, "active"), (240, 240, "active")],
    ("FAC-COM-04", "MED-INS-04"): [(14, 90, "active")],
    ("FAC-COM-04", "MED-EPI-01"): [(6, 140, "active")],
    ("FAC-COM-04", "MED-INF-10"): [(20, 100, "active")],
    ("FAC-COM-04", "MED-MET-11"): [(2400, 52, "active")],
    ("FAC-RUR-05", "MED-AMX-02"): [(95, 75, "active")],
    ("FAC-RUR-05", "MED-CEFT-03"): [(8, 80, "active")],
    ("FAC-RUR-05", "MED-MOR-08"): [(6, 95, "active")],
    ("FAC-RUR-05", "MED-NAL-09"): [(12, 160, "active")],
    ("FAC-RUR-05", "MED-ALB-05"): [(14, 70, "active")],
    ("FAC-COM-06", "MED-NAL-09"): [(11, 130, "active")],
    ("FAC-COM-06", "MED-HEP-06"): [(15, 110, "active")],
    ("FAC-COM-06", "MED-MOR-08"): [(140, 26, "active"), (160, 220, "active")],
    ("FAC-COM-06", "MED-INF-10"): [(18, 95, "active")],
}

CURATED_DEMAND: dict[tuple[str, str], tuple[float, float]] = {
    ("FAC-HUB-01", "MED-CEFT-03"): (14.0, 0.05),
    ("FAC-HUB-01", "MED-ALB-05"): (11.0, 0.04),
    ("FAC-HUB-01", "MED-EPI-01"): (6.0, 0.01),
    ("FAC-HUB-01", "MED-AMX-02"): (95.0, 0.25),
    ("FAC-HUB-01", "MED-MOR-08"): (9.0, 0.0),
    ("FAC-REG-02", "MED-CEFT-03"): (11.0, 0.16),
    ("FAC-REG-02", "MED-ALB-05"): (10.5, 0.18),
    ("FAC-REG-02", "MED-AZI-12"): (9.5, 0.14),
    ("FAC-REG-02", "MED-INS-04"): (8.0, 0.06),
    ("FAC-REG-02", "MED-HEP-06"): (7.0, 0.02),
    ("FAC-REG-03", "MED-INS-04"): (6.0, 0.01),
    ("FAC-REG-03", "MED-INF-10"): (7.5, -0.04),
    ("FAC-REG-03", "MED-EPI-01"): (7.0, 0.11),
    ("FAC-REG-03", "MED-HEP-06"): (8.5, 0.03),
    ("FAC-REG-03", "MED-AZI-12"): (6.0, 0.01),
    ("FAC-COM-04", "MED-INS-04"): (5.5, 0.10),
    ("FAC-COM-04", "MED-EPI-01"): (3.2, 0.04),
    ("FAC-COM-04", "MED-INF-10"): (6.0, 0.08),
    ("FAC-COM-04", "MED-MET-11"): (85.0, 0.2),
    ("FAC-RUR-05", "MED-AMX-02"): (36.0, 0.45),
    ("FAC-RUR-05", "MED-CEFT-03"): (4.0, 0.06),
    ("FAC-RUR-05", "MED-MOR-08"): (3.0, 0.04),
    ("FAC-RUR-05", "MED-NAL-09"): (3.5, 0.05),
    ("FAC-RUR-05", "MED-ALB-05"): (4.5, 0.07),
    ("FAC-COM-06", "MED-NAL-09"): (4.2, 0.08),
    ("FAC-COM-06", "MED-HEP-06"): (4.5, 0.06),
    ("FAC-COM-06", "MED-MOR-08"): (3.0, 0.01),
    ("FAC-COM-06", "MED-INF-10"): (5.0, 0.07),
}

FACILITY_DEMAND_SCALE = {
    "hub_hospital": 1.4,
    "regional_hospital": 1.0,
    "community_clinic": 0.55,
    "rural_health_center": 0.35,
}

BASE_DEMAND_BY_SKU = {
    "MED-EPI-01": 4.0,
    "MED-AMX-02": 70.0,
    "MED-CEFT-03": 7.5,
    "MED-INS-04": 6.5,
    "MED-ALB-05": 6.5,
    "MED-HEP-06": 6.0,
    "MED-ATR-07": 90.0,
    "MED-MOR-08": 5.0,
    "MED-NAL-09": 4.0,
    "MED-INF-10": 6.5,
    "MED-MET-11": 110.0,
    "MED-AZI-12": 7.0,
}

DEMO_USERS = [
    {
        "username": "admin",
        "email": "admin@medisupply.demo",
        "full_name": "Dr. Elena Vance (Network Director)",
        "role": "network_admin",
        "facility_code": None,
        "password": "DemoAdmin!2026",
    },
    {
        "username": "north_admin",
        "email": "north.admin@medisupply.demo",
        "full_name": "Marcus Chen (North Valley Admin)",
        "role": "hospital_admin",
        "facility_code": "FAC-REG-02",
        "password": "DemoNorth!2026",
    },
    {
        "username": "hub_manager",
        "email": "hub.manager@medisupply.demo",
        "full_name": "Priya Nair (Metro Central Pharmacy)",
        "role": "inventory_manager",
        "facility_code": "FAC-HUB-01",
        "password": "DemoHub!2026",
    },
    {
        "username": "viewer",
        "email": "viewer@medisupply.demo",
        "full_name": "Clinical Auditor (Read-Only)",
        "role": "viewer",
        "facility_code": None,
        "password": "DemoViewer!2026",
    },
]


def seed_database(db: Session, *, force_reset: bool = False) -> bool:
    """Populate realistic simulated healthcare inventory and RBAC accounts."""
    existing_count = db.scalar(select(func.count()).select_from(Facility)) or 0
    if existing_count > 0 and not force_reset:
        return False

    if force_reset:
        db.execute(delete(AlertAcknowledgement))
        db.execute(delete(AuditLog))
        db.execute(delete(DismissedRecommendation))
        db.execute(delete(InventoryMovement))
        db.execute(delete(TransferOrder))
        db.execute(delete(ProcurementOrder))
        db.execute(delete(ConsumptionLog))
        db.execute(delete(InventoryBatch))
        db.execute(delete(FacilityMedicinePolicy))
        db.execute(delete(Medicine))
        db.execute(delete(UserAccount))
        db.execute(delete(Facility))
        db.flush()

    rng = random.Random(20260401)
    today = date.today()

    facilities_by_code: dict[str, Facility] = {}
    for f_data in FACILITIES_DATA:
        fac = Facility(**f_data)
        db.add(fac)
        facilities_by_code[fac.code] = fac

    medicines_by_sku: dict[str, Medicine] = {}
    for m_data in MEDICINES_DATA:
        med = Medicine(**m_data)
        db.add(med)
        medicines_by_sku[med.sku] = med

    db.flush()

    # Seed RBAC demo user accounts
    for u in DEMO_USERS:
        fac_id = (
            facilities_by_code[u["facility_code"]].id
            if u["facility_code"] is not None
            else None
        )
        db.add(
            UserAccount(
                username=u["username"],
                email=u["email"],
                full_name=u["full_name"],
                role=u["role"],
                facility_id=fac_id,
                password_hash=hash_password(u["password"]),
                is_active=True,
            )
        )

    safety_days_map = {"critical": 7, "high": 5, "standard": 4}
    lot_counter = 1001
    batches_by_key: dict[tuple[str, str], list[InventoryBatch]] = {}

    for fac in facilities_by_code.values():
        scale = FACILITY_DEMAND_SCALE[fac.facility_type]
        for med in medicines_by_sku.values():
            if not med.description:
                med.description = f"{med.generic_name} ({med.strength} {med.dosage_form}) used for {med.category.lower()} care."
            if med.requires_cold_chain:
                med.storage_requirements = "Refrigerated cold chain (2–8°C); do not freeze"
            else:
                med.storage_requirements = "Controlled room temperature (15–25°C), dry storage"
            if med.requires_cold_chain and not fac.cold_chain_capable:
                continue

            key = (fac.code, med.sku)
            if key in CURATED_DEMAND:
                base_demand, trend = CURATED_DEMAND[key]
            else:
                base_demand = round(BASE_DEMAND_BY_SKU[med.sku] * scale, 1)
                trend = 0.01

            lead_time = med.default_lead_time_days + (
                2 if fac.facility_type == "rural_health_center" else 0
            )
            safety_days = safety_days_map[med.criticality]

            policy = FacilityMedicinePolicy(
                facility_id=fac.id,
                medicine_id=med.id,
                baseline_daily_demand=base_demand,
                lead_time_days=lead_time,
                safety_stock_days=safety_days,
                minimum_stock_units=max(5, int(round(base_demand * safety_days))),
                review_period_days=21,
                preferred_supplier=med.default_supplier,
            )
            db.add(policy)

            for days_ago in range(45, 0, -1):
                log_dt = today - timedelta(days=days_ago)
                day_idx = 45 - days_ago
                weekday_factor = 0.82 if log_dt.weekday() >= 5 else 1.06
                noise = rng.uniform(0.84, 1.18)
                expected = max(1.0, (base_demand + trend * day_idx) * weekday_factor * noise)
                consumed = int(round(expected))
                db.add(
                    ConsumptionLog(
                        facility_id=fac.id,
                        medicine_id=med.id,
                        log_date=log_dt,
                        units_consumed=consumed,
                        units_wasted_expired=0,
                    )
                )

            batch_specs = CURATED_BATCHES.get(
                key,
                [
                    (int(round(base_demand * 24)), 240, "active"),
                    (int(round(base_demand * 12)), 48, "active"),
                ],
            )
            created_batches: list[InventoryBatch] = []
            for qty, exp_days, status in batch_specs:
                lot_counter += 1
                lot_num = f"LOT-{med.sku.split('-')[1]}-{lot_counter}"
                rec_days_ago = rng.randint(25, 110)
                rec_date = today - timedelta(days=rec_days_ago)
                mfg_date = rec_date - timedelta(days=rng.randint(30, 90))
                batch = InventoryBatch(
                    facility_id=fac.id,
                    medicine_id=med.id,
                    lot_number=lot_num,
                    quantity=qty,
                    reserved_quantity=0,
                    manufacturing_date=mfg_date,
                    expiry_date=today + timedelta(days=exp_days),
                    received_date=rec_date,
                    supplier_name=med.default_supplier,
                    status=status,
                )
                db.add(batch)
                created_batches.append(batch)
            batches_by_key[key] = created_batches

    db.flush()

    for key, batch_list in list(batches_by_key.items())[:12]:
        b = batch_list[0]
        db.add(
            InventoryMovement(
                facility_id=b.facility_id,
                medicine_id=b.medicine_id,
                batch_id=b.id,
                movement_type="receipt",
                quantity_delta=b.quantity,
                balance_after=b.quantity,
                reference_code=f"INIT-{b.lot_number}",
                notes="Initial verified network inventory receipt",
            )
        )

    hub = facilities_by_code["FAC-HUB-01"]
    coast = facilities_by_code["FAC-COM-06"]
    north = facilities_by_code["FAC-REG-02"]
    nal = medicines_by_sku["MED-NAL-09"]
    amx = medicines_by_sku["MED-AMX-02"]

    nal_hub_batch = batches_by_key[("FAC-HUB-01", "MED-NAL-09")][0]
    amx_hub_batch = batches_by_key[("FAC-HUB-01", "MED-AMX-02")][1]
    amx_hub_batch.reserved_quantity = 200

    rural = facilities_by_code["FAC-RUR-05"]
    ceft = medicines_by_sku["MED-CEFT-03"]
    ceft_hub_batch = batches_by_key[("FAC-HUB-01", "MED-CEFT-03")][0]
    ceft_hub_batch.reserved_quantity = 40

    db.add(
        TransferOrder(
            reference_code="TRF-SEED-1003",
            source_facility_id=hub.id,
            target_facility_id=rural.id,
            medicine_id=ceft.id,
            source_batch_id=ceft_hub_batch.id,
            quantity=40,
            status="pending_approval",
            distance_km=170.5,
            estimated_transport_cost=135.83,
            estimated_value_saved=568.0,
            rationale_json=json.dumps(
                {
                    "summary": "Requested by Metro Central pharmacy to rescue 40 expiring Ceftriaxone vials for Sierra Foothills.",
                    "confidence_score": 93,
                }
            ),
        )
    )

    db.add(
        TransferOrder(
            reference_code="TRF-SEED-1001",
            source_facility_id=hub.id,
            target_facility_id=coast.id,
            medicine_id=nal.id,
            source_batch_id=nal_hub_batch.id,
            quantity=30,
            status="completed",
            distance_km=95.2,
            estimated_transport_cost=86.88,
            estimated_value_saved=1140.0,
            rationale_json=json.dumps(
                {
                    "summary": "Balanced Naloxone emergency stock before coastal weekend peak.",
                    "confidence_score": 91,
                }
            ),
            completed_at=utc_now() - timedelta(days=2),
        )
    )
    db.add(
        TransferOrder(
            reference_code="TRF-SEED-1002",
            source_facility_id=hub.id,
            target_facility_id=north.id,
            medicine_id=amx.id,
            source_batch_id=amx_hub_batch.id,
            quantity=200,
            status="in_transit",
            distance_km=80.4,
            estimated_transport_cost=77.26,
            estimated_value_saved=170.0,
            rationale_json=json.dumps(
                {
                    "summary": "Mid-week Amoxicillin replenishment for North Valley respiratory surge.",
                    "confidence_score": 88,
                }
            ),
        )
    )

    south = facilities_by_code["FAC-COM-04"]
    epi = medicines_by_sku["MED-EPI-01"]
    met = medicines_by_sku["MED-MET-11"]

    db.add(
        ProcurementOrder(
            po_number="PO-SEED-2001",
            facility_id=south.id,
            medicine_id=epi.id,
            quantity=60,
            unit_cost=epi.unit_cost,
            total_cost=round(60 * epi.unit_cost, 2),
            supplier_name=epi.default_supplier,
            lead_time_days=4,
            expected_delivery_date=today + timedelta(days=2),
            urgency="urgent",
            status="ordered",
            rationale_json=json.dumps(
                {
                    "summary": "Replenish Epinephrine emergency buffer at Southside Community Clinic.",
                    "confidence_score": 90,
                }
            ),
        )
    )
    db.add(
        ProcurementOrder(
            po_number="PO-SEED-2002",
            facility_id=south.id,
            medicine_id=met.id,
            quantity=1800,
            unit_cost=met.unit_cost,
            total_cost=round(1800 * met.unit_cost, 2),
            supplier_name=met.default_supplier,
            lead_time_days=7,
            expected_delivery_date=today - timedelta(days=1),
            urgency="routine",
            status="received",
            rationale_json=json.dumps(
                {
                    "summary": "Routine monthly Metformin stock replenishment.",
                    "confidence_score": 94,
                }
            ),
            received_at=utc_now() - timedelta(days=1),
        )
    )

    db.add_all(
        [
            AuditLog(
                actor_username="admin",
                actor_role="network_admin",
                action="transfer.completed",
                entity_type="transfer_order",
                entity_id="TRF-SEED-1001",
                facility_id=coast.id,
                summary="Completed Naloxone transfer (30 doses) from Metro Central to Coastline Urgent Care.",
                details_json=json.dumps({"quantity": 30, "medicine": "MED-NAL-09"}),
            ),
            AuditLog(
                actor_username="hub_manager",
                actor_role="inventory_manager",
                action="transfer.approved",
                entity_type="transfer_order",
                entity_id="TRF-SEED-1002",
                facility_id=hub.id,
                summary="Approved Amoxicillin transfer (200 capsules) from Metro Central to North Valley.",
                details_json=json.dumps({"quantity": 200, "medicine": "MED-AMX-02"}),
            ),
            AuditLog(
                actor_username="admin",
                actor_role="network_admin",
                action="procurement.created",
                entity_type="procurement_order",
                entity_id="PO-SEED-2001",
                facility_id=south.id,
                summary="Created urgent PO-SEED-2001 for 60 Epinephrine doses at Southside Clinic.",
                details_json=json.dumps({"quantity": 60, "medicine": "MED-EPI-01"}),
            ),
        ]
    )

    db.commit()
    return True
