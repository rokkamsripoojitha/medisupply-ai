"""Governance audit log endpoints."""

import json
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditLog, Facility

router = APIRouter(tags=["Governance"])


@router.get("/audit-logs")
def list_audit_logs(
    action: str | None = Query(default=None),
    facility_id: int | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Return immutable audit log entries of authorized user mutations."""
    facilities = {f.id: f.name for f in db.scalars(select(Facility))}
    stmt = select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)
    if action:
        escaped = action.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(AuditLog.action.ilike(f"%{escaped}%", escape="\\"))
    if facility_id is not None:
        stmt = stmt.where(AuditLog.facility_id == facility_id)

    rows = list(db.scalars(stmt))
    result = []
    for row in rows:
        try:
            details = json.loads(row.details_json)
        except json.JSONDecodeError:
            details = {}
        result.append(
            {
                "id": row.id,
                "actor_username": row.actor_username,
                "actor_role": row.actor_role,
                "action": row.action,
                "entity_type": row.entity_type,
                "entity_id": row.entity_id,
                "facility_id": row.facility_id,
                "facility_name": facilities.get(row.facility_id) if row.facility_id else "Network-Wide",
                "summary": row.summary,
                "details": details,
                "created_at": row.created_at.isoformat(),
            }
        )
    return result
