"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
import secrets
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_WEAK_SECRET_PREFIXES = ("replace-with", "changeme", "demo-secret", "example")


class Settings(BaseSettings):
    """Runtime settings for MediSupply AI."""

    app_name: str = "MediSupply AI"
    app_version: str = "1.0.0"
    api_prefix: str = "/api/v1"
    environment: str = Field(default="development")

    # Persistent PostgreSQL URL (e.g. Cloud SQL) takes priority over SQLite demo path
    database_url: str = Field(default="")
    database_path: str = Field(default="./data/medisupply.db")
    allow_ephemeral_sqlite: bool = Field(default=False)

    allowed_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173"
    )
    admin_api_token: str = Field(default="")
    jwt_secret_key: str = Field(default="")
    token_ttl_minutes: int = Field(default=480)

    # Optional external OpenAI-compatible LLM integration (disabled unless configured)
    llm_api_key: str = Field(default="")
    llm_base_url: str = Field(default="")
    llm_model: str = Field(default="gpt-4o-mini")

    log_level: str = Field(default="INFO")
    port: int = Field(default=8000)

    _ephemeral_secret: str = ""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def is_production(self) -> bool:
        """Return True when running with ENVIRONMENT=production or prod."""
        return self.environment.strip().lower() in ("production", "prod")

    @property
    def cors_origins(self) -> list[str]:
        """Parse comma-separated CORS origins without trailing slashes."""
        return [
            origin.strip().rstrip("/")
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]

    @property
    def is_postgres(self) -> bool:
        """Return True when configured with a PostgreSQL connection URL."""
        url = self.database_url.strip().lower()
        return url.startswith("postgresql") or url.startswith("postgres://")

    @property
    def resolved_database_path(self) -> Path:
        """Return resolved filesystem path for SQLite database."""
        return Path(self.database_path).expanduser().resolve()

    @property
    def signing_secret(self) -> str:
        """Return configured JWT secret or process-local cryptographic fallback (non-prod only)."""
        configured = self.jwt_secret_key.strip()
        if configured:
            return configured
        if self.is_production:
            raise RuntimeError(
                "JWT_SECRET_KEY is mandatory in production mode and cannot fall back to an ephemeral key."
            )
        if not self._ephemeral_secret:
            object.__setattr__(self, "_ephemeral_secret", secrets.token_urlsafe(32))
        return self._ephemeral_secret

    @property
    def has_external_llm(self) -> bool:
        """Return True only when an external LLM API key and endpoint are configured."""
        return bool(self.llm_api_key.strip() and self.llm_base_url.strip())

    def validate_runtime_security(self) -> None:
        """Fail safely if critical security or persistence settings are missing in production."""
        if not self.is_production:
            return

        jwt_val = self.jwt_secret_key.strip()
        if (
            len(jwt_val) < 32
            or any(jwt_val.lower().startswith(prefix) for prefix in _WEAK_SECRET_PREFIXES)
        ):
            raise RuntimeError(
                "Production startup aborted: JWT_SECRET_KEY must be set to a cryptographically "
                "random string of at least 32 characters."
            )

        if "*" in self.cors_origins:
            raise RuntimeError(
                "Production startup aborted: ALLOWED_ORIGINS must not contain wildcard '*'."
            )

        if not self.is_postgres and not self.allow_ephemeral_sqlite:
            raise RuntimeError(
                "Production startup aborted: DATABASE_URL (PostgreSQL / Cloud SQL) is required "
                "when ENVIRONMENT=production unless ALLOW_EPHEMERAL_SQLITE=true is explicitly set."
            )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
