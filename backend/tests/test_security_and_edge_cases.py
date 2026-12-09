"""Comprehensive security, edge-case, boundary-math, and transaction rollback tests."""

import asyncio
import base64
from datetime import date, timedelta
import hashlib
import hmac
import json
import time
import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.main import create_app
from app.models import Facility, InventoryBatch, Medicine, UserAccount
from app.security import InMemoryRateLimiter
from app.services.forecasting import classify_stockout_risk, compute_demand_stats
from app.services.ledger import DomainValidationError, dispense_fefo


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
    resp = asyncio.run(
        _api("POST", "/api/v1/auth/login", {"identifier": identifier, "password": password})
    )
    assert resp.status_code == 200
    assert resp.headers.get("cache-control") == "no-store"
    assert "content-security-policy" in resp.headers
    return resp.json()["access_token"]


def _forge_token(header: dict, payload: dict, secret: str) -> str:
    def _enc(obj: dict) -> str:
        raw = json.dumps(obj).encode("utf-8")
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")

    h = _enc(header)
    p = _enc(payload)
    sig = hmac.new(secret.encode("utf-8"), f"{h}.{p}".encode("ascii"), hashlib.sha256).digest()
    s = base64.urlsafe_b64encode(sig).rstrip(b"=").decode("ascii")
    return f"{h}.{p}.{s}"


def test_auth_failures_invalid_expired_tampered_and_stale_tokens(seeded_db: Session) -> None:
    # Wrong password and unknown account -> 401
    bad_pw = asyncio.run(
        _api("POST", "/api/v1/auth/login", {"identifier": "admin", "password": "wrong-password"})
    )
    assert bad_pw.status_code == 401

    unknown = asyncio.run(
        _api("POST", "/api/v1/auth/login", {"identifier": "nobody", "password": "DemoAdmin!2026"})
    )
    assert unknown.status_code == 401

    # Valid login
    admin_token = _login("admin", "DemoAdmin!2026")
    assert asyncio.run(_api("GET", "/api/v1/auth/me", token=admin_token)).status_code == 200

    # Tampered signature -> 401
    parts = admin_token.split(".")
    tampered = f"{parts[0]}.{parts[1]}.invalid_signature"
    assert asyncio.run(_api("GET", "/api/v1/auth/me", token=tampered)).status_code == 401

    # Expired token -> 401
    settings = get_settings()
    admin_user = seeded_db.scalar(select(UserAccount).where(UserAccount.username == "admin"))
    assert admin_user is not None
    expired = _forge_token(
        {"alg": "HS256", "typ": "JWT"},
        {
            "sub": "admin",
            "uid": admin_user.id,
            "role": "network_admin",
            "facility_id": None,
            "iat": int(time.time()) - 3600,
            "exp": int(time.time()) - 10,
        },
        settings.signing_secret,
    )
    assert asyncio.run(_api("GET", "/api/v1/auth/me", token=expired)).status_code == 401

    # Unsupported alg header -> 401
    bad_alg = _forge_token(
        {"alg": "none", "typ": "JWT"},
        {
            "sub": "admin",
            "uid": admin_user.id,
            "role": "network_admin",
            "facility_id": None,
            "iat": int(time.time()),
            "exp": int(time.time()) + 600,
        },
        settings.signing_secret,
    )
    assert asyncio.run(_api("GET", "/api/v1/auth/me", token=bad_alg)).status_code == 401

    # Stale token invalidated after role change & deactivation
    north_token = _login("north_admin", "DemoNorth!2026")
    north_user = seeded_db.scalar(select(UserAccount).where(UserAccount.username == "north_admin"))
    assert north_user is not None
    north_user.role = "viewer"
    north_user.facility_id = None
    seeded_db.commit()
    assert asyncio.run(_api("GET", "/api/v1/auth/me", token=north_token)).status_code == 401

    # Disabled user cannot log in
    north_user.is_active = False
    seeded_db.commit()
    disabled_login = asyncio.run(
        _api("POST", "/api/v1/auth/login", {"identifier": "north_admin", "password": "DemoNorth!2026"})
    )
    assert disabled_login.status_code == 401


def test_cross_facility_transfer_privilege_escalation_blocked(seeded_db: Session) -> None:
    hub = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-HUB-01"))
    north = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-REG-02"))
    amox = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-AMX-02"))
    assert hub and north and amox

    hub_batch = seeded_db.scalar(
        select(InventoryBatch)
        .where(
            InventoryBatch.facility_id == hub.id,
            InventoryBatch.medicine_id == amox.id,
            InventoryBatch.status == "active",
            InventoryBatch.quantity > 50,
        )
        .limit(1)
    )
    assert hub_batch is not None

    north_token = _login("north_admin", "DemoNorth!2026")
    hub_mgr_token = _login("hub_manager", "DemoHub!2026")
    admin_token = _login("admin", "DemoAdmin!2026")

    # Target hospital admin CANNOT immediately execute outbound deduction from another hospital
    steal_attempt = asyncio.run(
        _api(
            "POST",
            "/api/v1/redistribution/execute",
            {
                "source_batch_id": hub_batch.id,
                "target_facility_id": north.id,
                "quantity": 10,
                "submit_for_approval": False,
                "immediate_complete": True,
            },
            token=north_token,
        )
    )
    assert steal_attempt.status_code == 403

    # Inventory manager CANNOT set immediate_complete=True on own batch
    mgr_bypass = asyncio.run(
        _api(
            "POST",
            "/api/v1/redistribution/execute",
            {
                "source_batch_id": hub_batch.id,
                "target_facility_id": north.id,
                "quantity": 10,
                "submit_for_approval": False,
                "immediate_complete": True,
            },
            token=hub_mgr_token,
        )
    )
    assert mgr_bypass.status_code == 403

    # Target hospital admin CAN submit transfer request (pending_approval), NOT self-approve it
    req_resp = asyncio.run(
        _api(
            "POST",
            "/api/v1/redistribution/execute",
            {
                "source_batch_id": hub_batch.id,
                "target_facility_id": north.id,
                "quantity": 10,
                "submit_for_approval": True,
                "immediate_complete": False,
            },
            token=north_token,
        )
    )
    assert req_resp.status_code == 201
    assert req_resp.json()["status"] == "pending_approval"
    order_id = req_resp.json()["id"]

    # Target hospital admin trying to self-approve or skip directly to completed/in_transit -> blocked
    self_approve = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/redistribution/orders/{order_id}/status",
            {"status": "approved"},
            token=north_token,
        )
    )
    assert self_approve.status_code == 403
    skip_dispatch = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/redistribution/orders/{order_id}/status",
            {"status": "in_transit"},
            token=north_token,
        )
    )
    assert skip_dispatch.status_code == 403
    skip_complete = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/redistribution/orders/{order_id}/status",
            {"status": "completed"},
            token=north_token,
        )
    )
    assert skip_complete.status_code == 400

    # Network admin approves, then target hospital confirms delivery receipt -> 200
    assert (
        asyncio.run(
            _api(
                "PATCH",
                f"/api/v1/redistribution/orders/{order_id}/status",
                {"status": "approved"},
                token=admin_token,
            )
        ).status_code
        == 200
    )
    receipt = asyncio.run(
        _api(
            "PATCH",
            f"/api/v1/redistribution/orders/{order_id}/status",
            {"status": "completed"},
            token=north_token,
        )
    )
    assert receipt.status_code == 200
    assert receipt.json()["status"] == "completed"


def test_inventory_validation_duplicates_cold_chain_and_rollback(seeded_db: Session) -> None:
    admin_token = _login("admin", "DemoAdmin!2026")
    hub = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-HUB-01"))
    rural = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-RUR-05"))
    amox = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-AMX-02"))
    insulin = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-INS-04"))
    assert hub and rural and amox and insulin

    # Duplicate medicine SKU rejected -> 400
    dup_sku = asyncio.run(
        _api(
            "POST",
            "/api/v1/medicines",
            {
                "sku": "MED-AMX-02",
                "name": "Duplicate Amox",
                "generic_name": "Amoxicillin",
                "category": "Antibiotics",
                "unit_of_measure": "capsules",
                "unit_cost": 1.0,
                "default_supplier": "Pacific Pharma",
            },
            token=admin_token,
        )
    )
    assert dup_sku.status_code == 400

    # Whitespace-only lot rejected -> 422
    blank_lot = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/batches",
            {
                "facility_id": hub.id,
                "medicine_id": amox.id,
                "lot_number": "   ",
                "quantity": 10,
                "expiry_date": (date.today() + timedelta(days=90)).isoformat(),
            },
            token=admin_token,
        )
    )
    assert blank_lot.status_code == 422

    # Negative quantity rejected -> 422
    neg_qty = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/batches",
            {
                "facility_id": hub.id,
                "medicine_id": amox.id,
                "lot_number": "LOT-NEG",
                "quantity": -5,
                "expiry_date": (date.today() + timedelta(days=90)).isoformat(),
            },
            token=admin_token,
        )
    )
    assert neg_qty.status_code == 422

    # Cold-chain medicine at non-cold-chain rural clinic -> 400
    cold_fail = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/batches",
            {
                "facility_id": rural.id,
                "medicine_id": insulin.id,
                "lot_number": "LOT-COLD-ERR",
                "quantity": 10,
                "expiry_date": (date.today() + timedelta(days=90)).isoformat(),
            },
            token=admin_token,
        )
    )
    assert cold_fail.status_code == 400

    # Duplicate active batch lot rejected -> 400
    valid_payload = {
        "facility_id": hub.id,
        "medicine_id": amox.id,
        "lot_number": "LOT-UNIQ-2026",
        "quantity": 25,
        "expiry_date": (date.today() + timedelta(days=120)).isoformat(),
    }
    first = asyncio.run(_api("POST", "/api/v1/inventory/batches", valid_payload, token=admin_token))
    assert first.status_code == 201
    dup_lot = asyncio.run(_api("POST", "/api/v1/inventory/batches", valid_payload, token=admin_token))
    assert dup_lot.status_code == 400

    # Transaction atomicity check: over-dispensing leaves batch quantities untouched
    before_qty = seeded_db.get(InventoryBatch, first.json()["id"]).quantity  # type: ignore[union-attr]
    try:
        dispense_fefo(
            seeded_db,
            facility_id=hub.id,
            medicine_id=amox.id,
            quantity=99_999_999,
            actor_username="admin",
            actor_role="network_admin",
        )
        assert False, "Expected DomainValidationError on over-dispense"
    except DomainValidationError:
        pass
    seeded_db.expire_all()
    after_qty = seeded_db.get(InventoryBatch, first.json()["id"]).quantity  # type: ignore[union-attr]
    assert after_qty == before_qty


def test_csv_formula_injection_neutralized_and_malformed_csv_rejected(seeded_db: Session) -> None:
    admin_token = _login("admin", "DemoAdmin!2026")
    hub = seeded_db.scalar(select(Facility).where(Facility.code == "FAC-HUB-01"))
    amox = seeded_db.scalar(select(Medicine).where(Medicine.sku == "MED-AMX-02"))
    assert hub and amox

    # Receive batch with formula-injection-like lot & supplier
    inj = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/batches",
            {
                "facility_id": hub.id,
                "medicine_id": amox.id,
                "lot_number": "=1+1",
                "quantity": 12,
                "expiry_date": (date.today() + timedelta(days=100)).isoformat(),
                "supplier_name": "@SUM(1,2)",
            },
            token=admin_token,
        )
    )
    assert inj.status_code == 201

    exported = asyncio.run(_api("GET", "/api/v1/inventory/export"))
    assert exported.status_code == 200
    assert "'=1+1" in exported.text
    assert "'@SUM(1,2)" in exported.text
    assert ",Amoxicillin 500mg Capsules," in exported.text
    # Ensure negative days_to_expiry on seeded expired batches stays numeric without a leading quote
    assert any(
        cell.startswith("-") and cell[1:].isdigit()
        for line in exported.text.splitlines()[1:]
        for cell in line.split(",")
    )
    assert "'-" not in exported.text

    # Verify interactive docs CSP allows Swagger CDN while API keeps strict script-src 'self'
    docs_resp = asyncio.run(_api("GET", "/docs"))
    assert docs_resp.status_code == 200
    assert "cdn.jsdelivr.net" in docs_resp.headers.get("content-security-policy", "")

    # Malformed CSV missing required columns -> 400
    bad_csv = asyncio.run(
        _api(
            "POST",
            "/api/v1/inventory/import/preview",
            {"csv_text": "col1,col2\nfoo,bar"},
            token=admin_token,
        )
    )
    assert bad_csv.status_code == 400


def test_rate_limiter_bounds_and_forecast_boundary_math() -> None:
    limiter = InMemoryRateLimiter(max_keys=3)
    for i in range(4):
        limiter.check(f"ip:{i}", max_requests=2, window_seconds=60)
    assert len(limiter._buckets) <= 3

    limiter.check("client-a", max_requests=2, window_seconds=60)
    limiter.check("client-a", max_requests=2, window_seconds=60)
    try:
        limiter.check("client-a", max_requests=2, window_seconds=60)
        assert False, "Expected HTTPException 429"
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 429

    # Empty & single-point demand boundary cases
    empty = compute_demand_stats([], fallback_daily=4.0)
    assert empty.history_days == 0
    assert empty.forecast_daily == 4.0

    single = compute_demand_stats([12], fallback_daily=4.0)
    assert single.history_days == 1
    assert single.mean_daily == 12.0

    # Risk tier boundary checks
    assert classify_stockout_risk(usable_stock=0, days_of_supply=10, lead_time_days=4, safety_stock_days=5) == "critical"
    assert classify_stockout_risk(usable_stock=10, days_of_supply=3.9, lead_time_days=4, safety_stock_days=5) == "critical"
    assert classify_stockout_risk(usable_stock=20, days_of_supply=6.0, lead_time_days=4, safety_stock_days=5) == "high"
    assert classify_stockout_risk(usable_stock=40, days_of_supply=12.0, lead_time_days=4, safety_stock_days=5) == "moderate"
    assert classify_stockout_risk(usable_stock=100, days_of_supply=20.0, lead_time_days=4, safety_stock_days=5) == "healthy"
