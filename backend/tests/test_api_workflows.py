"""End-to-end API integration tests covering inventory, transfers, POs, and simulation."""

import asyncio
from datetime import date, timedelta
import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.main import create_app
from app.models import Facility, InventoryBatch, InventoryMovement, Medicine


async def _api(
    method: str,
    path: str,
    json_body: dict | None = None,
    token: str | None = None,
) -> httpx.Response:
    app = create_app()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        return await client.request(method, path, json=json_body, headers=headers)


def _login_admin() -> str:
    resp = asyncio.run(
        _api(
            "POST",
            "/api/v1/auth/login",
            {"identifier": "admin", "password": "DemoAdmin!2026"},
        )
    )
    assert resp.status_code == 200
    return resp.json()["access_token"]


def test_dashboard_and_stockout_forecast_endpoints(seeded_db: Session) -> None:
    dash = asyncio.run(_api("GET", "/api/v1/dashboard/summary"))
    assert dash.status_code == 200
    payload = dash.json()
    assert payload["kpis"]["total_facilities"] == 6
    assert payload["kpis"]["total_medicines_tracked"] == 12
    assert payload["kpis"]["total_active_units"] > 0
    assert len(payload["todays_recommended_actions"]) > 0
    assert len(payload["trend_series"]) > 14

    stockouts = asyncio.run(_api("GET", "/api/v1/intelligence/stockouts"))
    assert stockouts.status_code == 200
    items = stockouts.json()
    assert len(items) > 0
    first = items[0]

    traj = asyncio.run(
        _api(
            "GET",
            f"/api/v1/intelligence/stockouts/{first['facility_id']}/{first['medicine_id']}/forecast",
        )
    )
    assert traj.status_code == 200
    t_data = traj.json()
    assert len(t_data["historical_consumption"]) >= 25
    assert len(t_data["projection"]) == 31


def test_inventory_receipt_dispense_and_validation_guards(seeded_db: Session) -> None:
    token = _login_admin()
    hub = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-HUB-01"))
    rural = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-RUR-05"))
    insulin = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-INS-04"))
    amox = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-AMX-02"))
    assert hub and rural and insulin and amox

    # Reject cold-chain medicine at non-cold-chain rural facility
    cold_fail = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/batches",
            {
                "facility_id": rural.id,
                "medicine_id": insulin.id,
                "lot_number": "LOT-FAIL-CC",
                "quantity": 20,
                "expiry_date": (date.today() + timedelta(days=90)).isoformat(),
                "supplier_name": "ColdLine Biologics",
            },
            token=token,
        )
    )
    assert cold_fail.status_code == 400

    # Reject expired batch receipt
    exp_fail = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/batches",
            {
                "facility_id": hub.id,
                "medicine_id": amox.id,
                "lot_number": "LOT-EXPIRED",
                "quantity": 50,
                "expiry_date": (date.today() - timedelta(days=1)).isoformat(),
            },
            token=token,
        )
    )
    assert exp_fail.status_code == 400

    # Valid receipt + FEFO dispense
    ok_receipt = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/batches",
            {
                "facility_id": hub.id,
                "medicine_id": amox.id,
                "lot_number": "LOT-TEST-900",
                "quantity": 100,
                "expiry_date": (date.today() + timedelta(days=120)).isoformat(),
                "supplier_name": "Pacific Pharma Logistics",
            },
            token=token,
        )
    )
    assert ok_receipt.status_code == 201

    dispense_ok = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/consume",
            {
                "facility_id": hub.id,
                "medicine_id": amox.id,
                "quantity": 25,
            },
            token=token,
        )
    )
    assert dispense_ok.status_code == 200

    # Over-dispense must fail cleanly with 400
    over_dispense = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/consume",
            {
                "facility_id": hub.id,
                "medicine_id": amox.id,
                "quantity": 400_000,
            },
            token=token,
        )
    )
    assert over_dispense.status_code == 400


def test_transfer_lifecycle_preserves_inventory_conservation(seeded_db: Session) -> None:
    token = _login_admin()
    recs_resp = asyncio.run(_api("GET", "/api/v1/redistribution/recommendations"))
    assert recs_resp.status_code == 200
    recs = recs_resp.json()
    assert len(recs) > 0
    rec = recs[0]

    # Preview impact first
    preview = asyncio.run(
        _api(
            "POST",
            "/api/v1/redistribution/preview",
            {
                "source_batch_id": rec["source_batch_id"],
                "target_facility_id": rec["target_facility_id"],
                "quantity": rec["recommended_quantity"],
            },
        )
    )
    assert preview.status_code == 200
    assert preview.json()["feasible"] is True

    src_batch_before = seeded_db.get(InventoryBatch, rec["source_batch_id"])
    assert src_batch_before is not None
    qty_before = src_batch_before.quantity

    exec_resp = asyncio.run(
        _api(
            "POST",
            "/api/v1/redistribution/execute",
            {
                "source_batch_id": rec["source_batch_id"],
                "target_facility_id": rec["target_facility_id"],
                "quantity": rec["recommended_quantity"],
                "immediate_complete": False,
                "rationale": rec["explanation"],
            },
            token=token,
        )
    )
    assert exec_resp.status_code == 201
    order = exec_resp.json()
    assert order["status"] == "approved"

    seeded_db.expire_all()
    src_batch_reserved = seeded_db.get(InventoryBatch, rec["source_batch_id"])
    assert src_batch_reserved is not None
    assert src_batch_reserved.reserved_quantity >= rec["recommended_quantity"]

    complete_resp = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/redistribution/orders/{order['id']}/status",
            {"status": "completed"},
            token=token,
        )
    )
    assert complete_resp.status_code == 200
    assert complete_resp.json()["status"] == "completed"

    seeded_db.expire_all()
    src_batch_after = seeded_db.get(InventoryBatch, rec["source_batch_id"])
    assert src_batch_after is not None
    assert src_batch_after.quantity == qty_before - rec["recommended_quantity"]

    target_batch = seeded_db.scalar(
        select(InventoryBatch).where(
            InventoryBatch.facility_id == rec["target_facility_id"],
            InventoryBatch.medicine_id == rec["medicine_id"],
            InventoryBatch.lot_number == rec["lot_number"],
        )
    )
    assert target_batch is not None
    assert target_batch.quantity >= rec["recommended_quantity"]

    movements = list(
        seeded_db.scalars(
            select(InventoryMovement).where(
                InventoryMovement.reference_code == order["reference_code"]
            )
        )
    )
    assert {m.movement_type for m in movements} == {"transfer_out", "transfer_in"}


def test_procurement_create_and_receive_creates_batch(seeded_db: Session) -> None:
    token = _login_admin()
    recs = asyncio.run(_api("GET", "/api/v1/procurement/recommendations")).json()
    assert len(recs) > 0
    rec = recs[0]

    create_resp = asyncio.run(
        _api(
            "POST",
            "/api/v1/procurement/orders",
            {
                "facility_id": rec["facility_id"],
                "medicine_id": rec["medicine_id"],
                "quantity": rec["recommended_quantity"],
                "supplier_name": rec["supplier_name"],
                "lead_time_days": rec["lead_time_days"],
                "urgency": rec["urgency"],
                "rationale": rec["explanation"],
            },
            token=token,
        )
    )
    assert create_resp.status_code == 201
    po = create_resp.json()

    receive_resp = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/procurement/orders/{po['id']}/status",
            {"status": "received"},
            token=token,
        )
    )
    assert receive_resp.status_code == 200
    assert receive_resp.json()["status"] == "received"

    seeded_db.expire_all()
    mv = seeded_db.scalar(
        select(InventoryMovement).where(InventoryMovement.reference_code == po["po_number"])
    )
    assert mv is not None
    assert mv.movement_type == "receipt"
    assert mv.quantity_delta == rec["recommended_quantity"]
