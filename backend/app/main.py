"""FastAPI application entrypoint for MediSupply AI."""

from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.database import get_engine, get_session_factory, init_db
from app.routers import (
    alerts,
    assistant,
    audit,
    auth,
    dashboard,
    facilities,
    intelligence,
    inventory,
    medicines,
    procurement,
    redistribution,
    simulation,
    users,
)
from app.security import rate_limit, require_admin_token
from app.seed import seed_database


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Validate runtime config, initialize schema, and auto-seed simulated data if empty."""
    settings = get_settings()
    settings.validate_runtime_security()
    init_db()
    with get_session_factory()() as db:
        try:
            seed_database(db, force_reset=False)
        except IntegrityError:
            # Handle concurrent Cloud Run instance cold-start against empty database
            db.rollback()
    yield


def create_app() -> FastAPI:
    """Build and configure the FastAPI application instance."""
    settings = get_settings()
    settings.validate_runtime_security()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        lifespan=lifespan,
        description=(
            "AI-powered healthcare supply-chain intelligence platform for predictive "
            "stockouts, expiry risk, smart redistribution, procurement planning, and RBAC."
        ),
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Admin-Token"],
    )

    @app.middleware("http")
    async def add_security_headers(request: Request, call_next) -> Response:
        response: Response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "geolocation=(), camera=(), microphone=()"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        if request.url.path in ("/docs", "/docs/oauth2-redirect", "/redoc"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; "
                "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; "
                "font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net data:; "
                "img-src 'self' data: https://fastapi.tiangolo.com https://cdn.jsdelivr.net; "
                "worker-src 'self' blob:; "
                "connect-src 'self' https:; "
                "frame-ancestors 'none'"
            )
        else:
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; "
                "script-src 'self'; "
                "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
                "font-src 'self' https://fonts.gstatic.com data:; "
                "img-src 'self' data:; "
                "connect-src 'self' https:; "
                "frame-ancestors 'none'"
            )
        if settings.is_production:
            response.headers["Strict-Transport-Security"] = (
                "max-age=31536000; includeSubDomains"
            )
        if request.url.path.startswith(f"{settings.api_prefix}/auth") or request.url.path.startswith(
            f"{settings.api_prefix}/users"
        ):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get(f"{settings.api_prefix}/health", tags=["System"])
    def health_check() -> dict[str, object]:
        """Return service health, database connectivity, and runtime metadata."""
        try:
            with get_engine().connect() as conn:
                conn.execute(text("SELECT 1"))
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Database connectivity check failed.",
            ) from exc
        return {
            "status": "ok",
            "service": settings.app_name,
            "version": settings.app_version,
            "environment": settings.environment,
            "persistence_mode": (
                "postgresql-persistent" if settings.is_postgres else "sqlite-ephemeral-demo"
            ),
            "external_llm_enabled": settings.has_external_llm,
        }

    @app.post(
        f"{settings.api_prefix}/admin/verify",
        tags=["Admin"],
        dependencies=[
            Depends(rate_limit("admin", max_requests=10, window_seconds=60)),
            Depends(require_admin_token),
        ],
    )
    def verify_admin_access() -> dict[str, str]:
        """Verify administrative token configuration."""
        return {"status": "authorized"}

    @app.post(
        f"{settings.api_prefix}/admin/reset-demo-data",
        tags=["Admin"],
        dependencies=[
            Depends(rate_limit("admin_reset", max_requests=5, window_seconds=60)),
            Depends(require_admin_token),
        ],
    )
    def reset_demo_data() -> dict[str, str]:
        """Atomically restore simulated demo dataset (admin-token protected)."""
        with get_session_factory()() as db:
            seed_database(db, force_reset=True)
        return {"status": "reset_complete"}

    app.include_router(auth.router, prefix=settings.api_prefix)
    app.include_router(users.router, prefix=settings.api_prefix)
    app.include_router(dashboard.router, prefix=settings.api_prefix)
    app.include_router(facilities.router, prefix=settings.api_prefix)
    app.include_router(medicines.router, prefix=settings.api_prefix)
    app.include_router(inventory.router, prefix=settings.api_prefix)
    app.include_router(intelligence.router, prefix=settings.api_prefix)
    app.include_router(redistribution.router, prefix=settings.api_prefix)
    app.include_router(procurement.router, prefix=settings.api_prefix)
    app.include_router(simulation.router, prefix=settings.api_prefix)
    app.include_router(alerts.router, prefix=settings.api_prefix)
    app.include_router(audit.router, prefix=settings.api_prefix)
    app.include_router(assistant.router, prefix=settings.api_prefix)

    static_dir = Path(__file__).resolve().parent.parent / "static"
    if static_dir.is_dir():
        assets_dir = static_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str) -> FileResponse:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="API endpoint not found.",
                )
            requested = (static_dir / full_path).resolve()
            if (
                full_path
                and requested.is_file()
                and static_dir.resolve() in requested.parents
            ):
                return FileResponse(requested)
            return FileResponse(static_dir / "index.html")

    return app


app = create_app()
