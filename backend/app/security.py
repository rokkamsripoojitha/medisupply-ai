"""Authentication, RBAC authorization, password hashing, and rate limiting."""

import base64
from collections import defaultdict, deque
from dataclasses import dataclass
import hashlib
import hmac
import json
import secrets
import time
from typing import Callable
from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import UserAccount

ROLE_LABELS = {
    "network_admin": "Network Administrator",
    "hospital_admin": "Hospital Administrator",
    "inventory_manager": "Inventory Manager",
    "viewer": "Read-only Viewer",
}

ALL_ROLES = tuple(ROLE_LABELS.keys())
MUTATION_ROLES = ("network_admin", "hospital_admin", "inventory_manager")

_bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    """Hash a password using salted PBKDF2-HMAC-SHA256 (200,000 iterations)."""
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000
    ).hex()
    return f"pbkdf2_sha256$200000${salt}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a password against a stored PBKDF2-HMAC-SHA256 hash in constant time."""
    try:
        scheme, iter_str, salt, expected_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
    except (ValueError, TypeError):
        return False

    actual_hex = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations
    ).hex()
    return hmac.compare_digest(actual_hex, expected_hex)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def create_access_token(user: UserAccount) -> str:
    """Create a signed HMAC-SHA256 bearer token for an authenticated user."""
    settings = get_settings()
    now = int(time.time())
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload_dict = {
        "sub": user.username,
        "uid": user.id,
        "role": user.role,
        "facility_id": user.facility_id,
        "iat": now,
        "exp": now + settings.token_ttl_minutes * 60,
    }
    payload = _b64url_encode(json.dumps(payload_dict).encode("utf-8"))
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(
        settings.signing_secret.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    return f"{header}.{payload}.{_b64url_encode(sig)}"


@dataclass
class AuthenticatedUser:
    """Authenticated user principal extracted from verified bearer token."""

    id: int
    username: str
    email: str
    full_name: str
    role: str
    facility_id: int | None


def decode_access_token(token: str) -> dict:
    """Verify token signature and expiration, returning payload claims."""
    settings = get_settings()
    parts = token.split(".")
    if len(parts) != 3:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token format.",
        )
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        settings.signing_secret.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()

    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        provided_sig = _b64url_decode(sig_b64)
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
        ) from exc

    if header.get("alg") != "HS256" or header.get("typ") != "JWT":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unsupported token header.",
        )

    if not hmac.compare_digest(provided_sig, expected_sig):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token signature.",
        )

    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
        )
    return payload


def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthenticatedUser | None:
    """Return authenticated user if valid Bearer token is present, else None."""
    if credentials is None or not credentials.credentials:
        return None
    claims = decode_access_token(credentials.credentials)
    user = db.scalar(
        select(UserAccount).where(
            UserAccount.username == claims.get("sub"),
            UserAccount.is_active.is_(True),
        )
    )
    if (
        not user
        or claims.get("uid") != user.id
        or claims.get("role") != user.role
        or claims.get("facility_id") != user.facility_id
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User session no longer matches active account permissions.",
        )
    return AuthenticatedUser(
        id=user.id,
        username=user.username,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        facility_id=user.facility_id,
    )


def get_current_user(
    user: AuthenticatedUser | None = Depends(get_optional_user),
) -> AuthenticatedUser:
    """Require an authenticated user."""
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in to perform this action.",
        )
    return user


def require_roles(*allowed_roles: str) -> Callable:
    """Dependency enforcing role-based access control."""

    def _guard(user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
        if user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Role '{ROLE_LABELS.get(user.role, user.role)}' is not permitted "
                    "to perform this action."
                ),
            )
        return user

    return _guard


def assert_facility_access(user: AuthenticatedUser, facility_id: int) -> None:
    """Ensure hospital/inventory users can only mutate their assigned facility."""
    if user.role == "network_admin":
        return
    if user.role in ("hospital_admin", "inventory_manager"):
        if user.facility_id != facility_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: you are only authorized to manage your assigned facility.",
            )
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Read-only viewers cannot modify facility records.",
    )


def require_admin_token(
    x_admin_token: str | None = Header(default=None, alias="X-Admin-Token"),
) -> None:
    """Protect administrative operations with fail-closed token verification."""
    settings = get_settings()
    configured_token = settings.admin_api_token.strip()

    if not configured_token:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Administrative actions are disabled in this deployment.",
        )

    if not x_admin_token or not hmac.compare_digest(x_admin_token, configured_token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or missing administrative token.",
        )


class InMemoryRateLimiter:
    """Sliding-window in-memory rate limiter with bounded bucket memory."""

    def __init__(self, max_keys: int = 2000) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._max_keys = max_keys

    def check(self, key: str, *, max_requests: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        if key not in self._buckets and len(self._buckets) >= self._max_keys:
            expired_keys = [
                k for k, q in self._buckets.items() if not q or q[-1] < cutoff
            ]
            for k in expired_keys:
                del self._buckets[k]
            while len(self._buckets) >= self._max_keys:
                oldest_key = next(iter(self._buckets))
                del self._buckets[oldest_key]
        bucket = self._buckets[key]
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please wait a moment before retrying.",
            )
        bucket.append(now)

    def clear(self) -> None:
        self._buckets.clear()


rate_limiter = InMemoryRateLimiter()


def rate_limit(scope: str, *, max_requests: int = 20, window_seconds: int = 60) -> Callable:
    """FastAPI dependency applying sliding-window rate limiting per client IP & scope."""

    def _dependency(request: Request) -> None:
        client_host = request.client.host if request.client else "unknown"
        rate_limiter.check(
            f"{scope}:{client_host}",
            max_requests=max_requests,
            window_seconds=window_seconds,
        )

    return _dependency
