"""Alert Centre notification endpoints."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import AuthenticatedUser, require_roles, ALL_ROLES
from app.services.alerts import acknowledge_alert, acknowledge_all_alerts, compute_alerts

router = APIRouter(tags=["Alerts"])


@router.get("/alerts")
def get_alerts(
    severity: str | None = Query(default=None),
    unread_only: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> dict:
    """Return deduplicated network alerts and unread counters."""
    return compute_alerts(db, severity=severity, unread_only=unread_only)


@router.post("/alerts/{alert_key:path}/read")
def mark_alert_read(
    alert_key: str,
    user: AuthenticatedUser = Depends(require_roles(*ALL_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Mark an alert notification as read."""
    acknowledge_alert(db, alert_key=alert_key, username=user.username)
    return {"status": "acknowledged", "alert_key": alert_key}


@router.post("/alerts/mark-all-read")
def mark_all_read(
    user: AuthenticatedUser = Depends(require_roles(*ALL_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    """Mark all currently active alerts as read."""
    count = acknowledge_all_alerts(db, username=user.username)
    return {"acknowledged_count": count}
