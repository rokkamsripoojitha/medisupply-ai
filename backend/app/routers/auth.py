"""Authentication and RBAC session endpoints."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Facility, UserAccount
from app.schemas import LoginRequest
from app.security import (
    ROLE_LABELS,
    AuthenticatedUser,
    create_access_token,
    get_current_user,
    rate_limit,
    verify_password,
)
from app.services.ledger import record_audit

router = APIRouter(tags=["Authentication"])


@router.post("/auth/login", dependencies=[Depends(rate_limit("auth_login", max_requests=25, window_seconds=60))])
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> dict:
    """Authenticate a user and issue a signed RBAC bearer token."""
    ident = payload.identifier.strip().lower()
    user = db.scalar(
        select(UserAccount).where(
            or_(UserAccount.username == ident, UserAccount.email == ident),
            UserAccount.is_active.is_(True),
        )
    )
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username/email or password.",
        )

    token = create_access_token(user)
    facility_name = None
    if user.facility_id is not None:
        fac = db.get(Facility, user.facility_id)
        facility_name = fac.name if fac else None

    record_audit(
        db,
        actor_username=user.username,
        actor_role=user.role,
        action="auth.login",
        entity_type="user_account",
        entity_id=user.id,
        facility_id=user.facility_id,
        summary=f"Signed in as {ROLE_LABELS.get(user.role, user.role)}.",
    )
    db.commit()

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role,
            "role_label": ROLE_LABELS.get(user.role, user.role),
            "facility_id": user.facility_id,
            "facility_name": facility_name,
        },
    }


@router.get("/auth/me")
def get_me(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Return currently authenticated user profile and RBAC permissions."""
    facility_name = None
    if user.facility_id is not None:
        fac = db.get(Facility, user.facility_id)
        facility_name = fac.name if fac else None
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "role_label": ROLE_LABELS.get(user.role, user.role),
        "facility_id": user.facility_id,
        "facility_name": facility_name,
    }


@router.get("/auth/demo-directory")
def list_demo_roles(db: Session = Depends(get_db)) -> list[dict]:
    """List simulated demo user roles and assigned facilities (never exposes password hashes)."""
    facilities = {f.id: f.name for f in db.scalars(select(Facility))}
    users = list(db.scalars(select(UserAccount).order_by(UserAccount.id.asc())))
    return [
        {
            "username": u.username,
            "email": u.email,
            "full_name": u.full_name,
            "role": u.role,
            "role_label": ROLE_LABELS.get(u.role, u.role),
            "facility_id": u.facility_id,
            "facility_name": facilities.get(u.facility_id) if u.facility_id else "All Facilities",
        }
        for u in users
    ]
