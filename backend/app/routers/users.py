"""Network Administrator user and RBAC role management endpoints."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Facility, UserAccount
from app.schemas import UserCreateRequest, UserUpdateRequest
from app.security import ROLE_LABELS, AuthenticatedUser, hash_password, require_roles
from app.services.ledger import record_audit

router = APIRouter(tags=["Users & Roles"])


@router.get("/users")
def list_users(
    _admin: AuthenticatedUser = Depends(require_roles("network_admin")),
    db: Session = Depends(get_db),
) -> list[dict]:
    """List all user accounts and assigned facility scopes (Network Admin only)."""
    facilities = {f.id: f.name for f in db.scalars(select(Facility))}
    users = list(db.scalars(select(UserAccount).order_by(UserAccount.id.asc())))
    return [
        {
            "id": u.id,
            "username": u.username,
            "email": u.email,
            "full_name": u.full_name,
            "role": u.role,
            "role_label": ROLE_LABELS.get(u.role, u.role),
            "facility_id": u.facility_id,
            "facility_name": facilities.get(u.facility_id) if u.facility_id else "All Facilities",
            "is_active": u.is_active,
            "created_at": u.created_at.isoformat(),
        }
        for u in users
    ]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreateRequest,
    admin: AuthenticatedUser = Depends(require_roles("network_admin")),
    db: Session = Depends(get_db),
) -> dict:
    """Create a new RBAC user account with salted PBKDF2 password hash."""
    uname = payload.username.strip().lower()
    email = payload.email.strip().lower()
    exists = db.scalar(
        select(UserAccount).where(or_(UserAccount.username == uname, UserAccount.email == email))
    )
    if exists is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A user with this username or email already exists.",
        )

    if payload.role in ("hospital_admin", "inventory_manager") and payload.facility_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Facility-scoped roles require an assigned facility_id.",
        )

    if payload.facility_id is not None and db.get(Facility, payload.facility_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found.")

    user = UserAccount(
        username=uname,
        email=email,
        full_name=payload.full_name.strip(),
        role=payload.role,
        facility_id=None if payload.role in ("network_admin", "viewer") else payload.facility_id,
        password_hash=hash_password(payload.password),
        is_active=True,
    )
    db.add(user)
    db.flush()

    record_audit(
        db,
        actor_username=admin.username,
        actor_role=admin.role,
        action="user.created",
        entity_type="user_account",
        entity_id=user.id,
        facility_id=user.facility_id,
        summary=f"Created user '{user.username}' with role {user.role}.",
    )
    db.commit()
    db.refresh(user)
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "role": user.role,
        "facility_id": user.facility_id,
        "is_active": user.is_active,
    }


@router.patch("/users/{user_id}")
def update_user(
    user_id: int,
    payload: UserUpdateRequest,
    admin: AuthenticatedUser = Depends(require_roles("network_admin")),
    db: Session = Depends(get_db),
) -> dict:
    """Update user role, facility assignment, or active state."""
    user = db.get(UserAccount, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if user.id == admin.id and payload.is_active is False:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot deactivate your own active session account.",
        )

    if payload.role is not None:
        user.role = payload.role
        if payload.role in ("network_admin", "viewer"):
            user.facility_id = None
    if payload.facility_id is not None:
        if db.get(Facility, payload.facility_id) is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found.")
        user.facility_id = payload.facility_id
    if payload.is_active is not None:
        user.is_active = payload.is_active
    if user.role in ("hospital_admin", "inventory_manager") and user.facility_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Facility-scoped roles require an assigned facility_id.",
        )

    record_audit(
        db,
        actor_username=admin.username,
        actor_role=admin.role,
        action="user.updated",
        entity_type="user_account",
        entity_id=user.id,
        facility_id=user.facility_id,
        summary=f"Updated user '{user.username}' (role={user.role}, active={user.is_active}).",
    )
    db.commit()
    db.refresh(user)
    return {
        "id": user.id,
        "username": user.username,
        "role": user.role,
        "facility_id": user.facility_id,
        "is_active": user.is_active,
    }
