"""Shared pytest fixtures for isolated SQLite database testing."""

from pathlib import Path
import pytest
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_session_factory, init_db, reset_engine_cache
from app.security import rate_limiter
from app.seed import seed_database


@pytest.fixture()
def seeded_db(tmp_path: Path, monkeypatch) -> Session:
    """Provide an isolated, seeded SQLite session for unit and API tests."""
    db_file = tmp_path / "test_medisupply.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_file))
    monkeypatch.setenv("ADMIN_API_TOKEN", "test-admin-secret")
    get_settings.cache_clear()
    reset_engine_cache()
    rate_limiter.clear()

    init_db()
    factory = get_session_factory()
    db = factory()
    seed_database(db, force_reset=True)
    try:
        yield db
    finally:
        db.close()
        reset_engine_cache()
        get_settings.cache_clear()
