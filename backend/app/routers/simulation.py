"""What-if supply-chain simulation endpoints."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import SimulationRequest
from app.services.simulation import run_what_if_simulation

router = APIRouter(tags=["Simulation"])


@router.post("/simulation/run")
def execute_simulation(
    payload: SimulationRequest, db: Session = Depends(get_db)
) -> dict:
    """Run non-destructive what-if scenario against live inventory & demand baselines."""
    return run_what_if_simulation(
        db,
        demand_multiplier=payload.demand_multiplier,
        lead_time_delta_days=payload.lead_time_delta_days,
        disrupted_facility_id=payload.disrupted_facility_id,
        stock_reduction_pct=payload.stock_reduction_pct,
        category=payload.category,
        medicine_id=payload.medicine_id,
        horizon_days=payload.horizon_days,
        enable_redistribution=payload.enable_redistribution,
    )
