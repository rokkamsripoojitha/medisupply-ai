"""Contextual MediSupply AI Assistant endpoints."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import AssistantChatRequest
from app.security import rate_limit
from app.services.assistant import answer_supply_question

router = APIRouter(tags=["AI Assistant"])


@router.post(
    "/assistant/chat",
    dependencies=[Depends(rate_limit("assistant_chat", max_requests=40, window_seconds=60))],
)
def chat_with_assistant(
    payload: AssistantChatRequest,
    db: Session = Depends(get_db),
) -> dict:
    """Answer natural-language supply-chain questions grounded in live SQLite data."""
    return answer_supply_question(
        db,
        question=payload.question,
        context_medicine_id=payload.context_medicine_id,
        context_facility_id=payload.context_facility_id,
    )
