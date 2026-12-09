"""Tests for RBAC security, medicine CRUD, CSV import, alerts, audit logs, and AI assistant."""

import asyncio
from datetime import date, timedelta
import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.main import create_app
from app.models import Facility, Medicine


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


def _login(identifier: str, password: str) -> str:
    r = asyncio.run(
        _api("POST", "/api/v1/auth/login", {"identifier": identifier, "password": password})
    )
    assert r.status_code == 200
    return r.json()["access_token"]


def test_rbac_enforcement_and_facility_scoping(seeded_db: Session) -> None:
    hub = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-HUB-01"))
    north = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-REG-02"))
    amox = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-AMX-02"))
    assert hub and north and amox

    batch_payload = {
        "facility_id": hub.id,
        "medicine_id": amox.id,
        "lot_number": "LOT-RBAC-1",
        "quantity": 50,
        "expiry_date": (date.today() + timedelta(days=90)).isoformat(),
        "supplier_name": "Pacific Pharma Logistics",
    }

    # Unauthenticated write -> 401
    unauth = asyncio.run(_api("POST", "/api/v1/inventory/batches", batch_payload))
    assert unauth.status_code == 401

    # Viewer role write -> 403
    viewer_token = _login("viewer", "DemoViewer!2026")
    viewer_res = asyncio.run(
        _api("POST", "/api/v1/inventory/batches", batch_payload, token=viewer_token)
    )
    assert viewer_res.status_code == 403

    # North Valley Hospital Admin trying to modify Metro Central Hub -> 403
    north_token = _login("north_admin", "DemoNorth!2026")
    cross_fac = asyncio.run(
        _api("POST", "/api/v1/inventory/batches", batch_payload, token=north_token)
    )
    assert cross_fac.status_code == 403

    # North Valley Hospital Admin modifying North Valley -> 201
    own_payload = {**batch_payload, "facility_id": north.id, "lot_number": "LOT-NORTH-OK"}
    own_res = asyncio.run(
        _api("POST", "/api/v1/inventory/batches", own_payload, token=north_token)
    )
    assert own_res.status_code == 201


def test_medicine_crud_safe_archival_and_profile(seeded_db: Session) -> None:
    admin_token = _login("admin", "DemoAdmin!2026")
    manager_token = _login("hub_manager", "DemoHub!2026")

    # Create new medicine (Paracetamol)
    create_resp = asyncio.run(
        _api(
            "POST",
            "/api/v1/medicines",
            {
                "sku": "MED-PARA-500",
                "name": "Paracetamol 500mg Tablets",
                "generic_name": "Acetaminophen",
                "category": "Analgesics",
                "strength": "500mg",
                "dosage_form": "Tablet",
                "manufacturer": "NovaGen Pharmaceuticals",
                "unit_of_measure": "tablets",
                "unit_cost": 0.18,
                "criticality": "standard",
                "requires_cold_chain": False,
                "default_lead_time_days": 4,
                "min_transfer_shelf_life_days": 14,
                "default_supplier": "Pacific Pharma Logistics",
            },
            token=admin_token,
        )
    )
    assert create_resp.status_code == 201
    new_med_id = create_resp.json()["id"]

    # Update medicine
    upd_resp = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/medicines/{new_med_id}",
            {"unit_cost": 0.22},
            token=admin_token,
        )
    )
    assert upd_resp.status_code == 200

    # Profile + network search
    prof_resp = asyncio.run(_api("GET", f"/api/v1/medicines/{new_med_id}/profile"))
    assert prof_resp.status_code == 200
    assert prof_resp.json()["medicine"]["sku"] == "MED-PARA-500"

    net_search = asyncio.run(
        _api("GET", "/api/v1/medicines/network-search?query=Paracetamol")
    )
    assert net_search.status_code == 200
    assert len(net_search.json()) == 1

    # Referenced medicine (Amoxicillin) cannot be hard-deleted -> 409 Conflict
    amox = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-AMX-02"))
    assert amox is not None
    conflict = asyncio.run(
        _api("DELETE", f"/api/v1/medicines/{amox.id}", token=admin_token)
    )
    assert conflict.status_code == 409

    # Manager cannot archive medicine -> 403
    forbidden = asyncio.run(
        _api(
            "DELETE",
            f"/api/v1/medicines/{new_med_id}?archive_only=true",
            token=manager_token,
        )
    )
    assert forbidden.status_code == 403

    # Unreferenced medicine can be cleanly deleted by network_admin
    deleted = asyncio.run(
        _api("DELETE", f"/api/v1/medicines/{new_med_id}", token=admin_token)
    )
    assert deleted.status_code == 200
    assert deleted.json()["status"] == "deleted"


def test_csv_import_validation_and_commit(seeded_db: Session) -> None:
    admin_token = _login("admin", "DemoAdmin!2026")
    future = (date.today() + timedelta(days=180)).isoformat()
    past = (date.today() - timedelta(days=5)).isoformat()

    bad_csv = (
        "facility_code,medicine_sku,lot_number,quantity,expiry_date\n"
        f"FAC-HUB-01,MED-AMX-02,LOT-CSV-1,-10,{future}\n"
        f"FAC-RUR-05,MED-INS-04,LOT-CSV-2,20,{future}\n"
        f"FAC-HUB-01,MED-AMX-02,LOT-CSV-3,50,{past}\n"
    )
    prev_bad = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/import/preview",
            {"csv_text": bad_csv},
            token=admin_token,
        )
    )
    assert prev_bad.status_code == 200
    assert prev_bad.json()["error_rows"] == 3
    assert prev_bad.json()["valid_rows"] == 0

    good_csv = (
        "facility_code,medicine_sku,lot_number,quantity,expiry_date,supplier_name\n"
        f"FAC-HUB-01,MED-AMX-02,LOT-CSV-GOOD1,150,{future},Pacific Pharma Logistics\n"
    )
    commit_ok = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/import/commit",
            {"csv_text": good_csv},
            token=admin_token,
        )
    )
    assert commit_ok.status_code == 201
    assert commit_ok.json()["imported_count"] == 1

    # Export CSV works
    export_res = asyncio.run(_api("GET", "/api/v1/inventory/export"))
    assert export_res.status_code == 200
    assert "LOT-CSV-GOOD1" in export_res.text


def test_alerts_audit_and_grounded_assistant(seeded_db: Session) -> None:
    admin_token = _login("admin", "DemoAdmin!2026")

    alerts_res = asyncio.run(_api("GET", "/api/v1/alerts"))
    assert alerts_res.status_code == 200
    alerts = alerts_res.json()["alerts"]
    assert len(alerts) > 0

    first_key = alerts[0]["alert_key"]
    ack_res = asyncio.run(
        _api("POST", f"/api/v1/alerts/{first_key}/read", token=admin_token)
    )
    assert ack_res.status_code == 200

    audit_res = asyncio.run(_api("GET", "/api/v1/audit-logs"))
    assert audit_res.status_code == 200
    assert len(audit_res.json()) > 0

    # Grounded AI Assistant: stockout question, unknown medicine, and 20% simulation
    q1 = asyncio.run(
        _api(
            "POST",
            "/api/v1/assistant/chat",
            {"question": "Which medicines are most likely to run out this week?"},
        )
    )
    assert q1.status_code == 200
    assert q1.json()["engine_mode"] == "deterministic_grounded"
    assert len(q1.json()["observed_data"]) > 0

    q_missing = asyncio.run(
        _api(
            "POST",
            "/api/v1/assistant/chat",
            {"question": "Which hospital has excess paracetamol stock?"},
        )
    )
    assert q_missing.status_code == 200
    assert "could not find Paracetamol" in q_missing.json()["answer"]

    q_sim = asyncio.run(
        _api(
            "POST",
            "/api/v1/assistant/chat",
            {"question": "What happens if demand increases by 20%?"},
        )
    )
    assert q_sim.status_code == 200
    assert "1.20x" in q_sim.json()["answer"]


def test_user_facility_management_and_two_step_transfer_approval(seeded_db: Session) -> None:
    admin_token = _login("admin", "DemoAdmin!2026")
    manager_token = _login("hub_manager", "DemoHub!2026")
    hub = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-HUB-01"))
    assert hub is not None

    # Only Network Admin can list/create users
    assert asyncio.run(_api("GET", "/api/v1/users", token=manager_token)).status_code == 403
    users_res = asyncio.run(_api("GET", "/api/v1/users", token=admin_token))
    assert users_res.status_code == 200
    assert len(users_res.json()) == 4

    new_user = asyncio.run(
        _api(
            "POST",
            "/api/v1/users",
            {
                "username": "south_mgr",
                "email": "south@medisupply.demo",
                "full_name": "Samira Patel",
                "role": "inventory_manager",
                "facility_id": hub.id,
                "password": "StrongPass!2026",
            },
            token=admin_token,
        )
    )
    assert new_user.status_code == 201

    # Facility update (Network Admin only)
    fac_upd = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/facilities/{hub.id}",
            {"storage_capacity_units": 55000},
            token=admin_token,
        )
    )
    assert fac_upd.status_code == 200
    assert fac_upd.json()["storage_capacity_units"] == 55000

    # Inventory manager submits transfer -> enters pending_approval
    recs = asyncio.run(
        _api("GET", f"/api/v1/redistribution/recommendations?facility_id={hub.id}")
    ).json()
    assert len(recs) > 0
    rec = recs[0]
    req_tr = asyncio.run(
        _api(
            "POST",
            "/api/v1/redistribution/execute",
            {
                "source_batch_id": rec["source_batch_id"],
                "target_facility_id": rec["target_facility_id"],
                "quantity": rec["recommended_quantity"],
                "submit_for_approval": True,
            },
            token=manager_token,
        )
    )
    assert req_tr.status_code == 201
    order_id = req_tr.json()["id"]
    assert req_tr.json()["status"] == "pending_approval"

    # Inventory manager cannot approve own pending request -> 403
    deny_mgr = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/redistribution/orders/{order_id}/status",
            {"status": "approved"},
            token=manager_token,
        )
    )
    assert deny_mgr.status_code == 403

    # Network admin approves -> approved
    approve_admin = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/redistribution/orders/{order_id}/status",
            {"status": "approved"},
            token=admin_token,
        )
    )
    assert approve_admin.status_code == 200
    assert approve_admin.json()["status"] == "approved"

    # Dashboard facility & date filters
    dash_fac = asyncio.run(
        _api("GET", f"/api/v1/dashboard/summary?facility_id={hub.id}&days=30")
    )
    assert dash_fac.status_code == 200
    assert len(dash_fac.json()["risk_distribution"]) == 4
