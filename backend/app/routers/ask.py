"""Ask the match: questions about a finished match, answered only from its data."""

from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.services import ask as ask_service
from app.services.ai import AIError, get_provider
from app.services.football import get_football_service
from app.services.providers import ProviderError

router = APIRouter()
logger = logging.getLogger(__name__)

AI_CALLS_PER_HOUR = 20
ai_limiter = RateLimiter(AI_CALLS_PER_HOUR, 3600)


class AskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., max_length=ask_service.MAX_QUESTION)
    lang: Literal["en", "bn"] = "en"

    @field_validator("question")
    @classmethod
    def not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Ask a question about this match.")
        return value


@router.get("/suggestions")
def suggestions(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, list[str]]:
    """Suggested questions per language (the demo script pre-generates these exact texts)."""
    return ask_service.SUGGESTIONS


@router.post("/matches/{match_id}", response_model=None)
async def ask_match(
    request: AskRequest,
    match_id: int = Path(..., ge=1),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any] | JSONResponse:
    """A short answer from this match's facts only, with the facts used as evidence.
    Saved answers are free; new ones count against 20 AI calls an hour per user."""
    try:
        return await ask_service.ask(
            get_football_service(),
            get_provider,
            match_id,
            request.question,
            request.lang,
            allow_ai_call=lambda: ai_limiter.allow(current_user["id"]),
        )
    except ask_service.NotFinished:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="You can ask about a match once it has finished.") from None
    except ask_service.RateLimited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="You've asked a lot of new questions this hour. Saved answers still work; try a new one later.",
        ) from None
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from None
    except AIError as exc:
        logger.warning("Ask: AI call failed [%s] %s", exc.code, exc)
        # `code` lets the panel tell the cases apart (not_configured, refused, quota, timeout, ...).
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.public_message, "code": exc.code})
