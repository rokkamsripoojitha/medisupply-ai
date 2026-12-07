"""Smoke tests for health, security headers, and admin endpoint protection."""

import asyncio
from pathlib import Path
import httpx

from app.config import get_settings
from app.database import init_db, reset_engine_cache
from app.main import create_app


async def _request(method: str, path: str, headers: dict[str, str] | None = None) -> httpx.Response:
    app = create_app()
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        return await client.request(method, path, headers=headers)


def test_health_endpoint_and_security_headers(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "health.db"))
    get_settings.cache_clear()
    reset_engine_cache()
    init_db()

    response = asyncio.run(_request("GET", "/api/v1/health"))
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "MediSupply AI"
    assert payload["persistence_mode"] == "sqlite-ephemeral-demo"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"

    reset_engine_cache()
    get_settings.cache_clear()


def test_admin_endpoint_fails_closed_without_token(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "admin1.db"))
    monkeypatch.setenv("ADMIN_API_TOKEN", "")
    get_settings.cache_clear()
    reset_engine_cache()
    init_db()

    assert asyncio.run(_request("POST", "/api/v1/admin/verify")).status_code == 503
    assert asyncio.run(_request("POST", "/api/v1/admin/reset-demo-data")).status_code == 503

    reset_engine_cache()
    get_settings.cache_clear()


def test_admin_endpoint_enforces_valid_token(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "admin2.db"))
    monkeypatch.setenv("ADMIN_API_TOKEN", "test-secret-token")
    get_settings.cache_clear()
    reset_engine_cache()
    init_db()

    denied = asyncio.run(
        _request("POST", "/api/v1/admin/verify", headers={"X-Admin-Token": "wrong"})
    )
    assert denied.status_code == 403

    allowed = asyncio.run(
        _request(
            "POST",
            "/api/v1/admin/reset-demo-data",
            headers={"X-Admin-Token": "test-secret-token"},
        )
    )
    assert allowed.status_code == 200
    assert allowed.json() == {"status": "reset_complete"}

    reset_engine_cache()
    get_settings.cache_clear()
