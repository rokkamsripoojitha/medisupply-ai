"""Predictive stockout and expiry intelligence endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.expiry import compute_expiry_intelligence
from app.services.forecasting import (
    compute_forecast_trajectory,
    compute_stockout_assessments,
)

router = APIRouter(tags=["Intelligence"])


@router.get("/intelligence/stockouts")
def get_stockout_predictions(
    facility_id: int | None = Query(default=None),
    medicine_id: int | None = Query(default=None),
    risk_level: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Return predictive stockout assessments with plain-language explanations."""
    return compute_stockout_assessments(
        db,
        facility_id=facility_id,
        medicine_id=medicine_id,
        risk_level=risk_level,
    )


@router.get("/intelligence/stockouts/{facility_id}/{medicine_id}/forecast")
def get_stockout_forecast_trajectory(
    facility_id: int,
    medicine_id: int,
    horizon_days: int = Query(default=30, ge=7, le=90),
    db: Session = Depends(get_db),
) -> dict:
    """Return 30-day historical usage and forward stock trajectory with uncertainty band."""
    data = compute_forecast_trajectory(
        db,
        facility_id=facility_id,
        medicine_id=medicine_id,
        horizon_days=horizon_days,
    )
    if data is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No stocking policy found for this facility and medicine.",
        )
    return data


@router.get("/intelligence/expiry")
def get_expiry_intelligence(
    facility_id: int | None = Query(default=None),
    max_days: int = Query(default=365, ge=7, le=3650),
    db: Session = Depends(get_db),
) -> dict:
    """Return FEFO expiry risk buckets and projected unconsumed waste per batch."""
    return compute_expiry_intelligence(db, facility_id=facility_id, max_days=max_days)
