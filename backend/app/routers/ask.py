"""Ask the match (questions about a finished match, answered only from its data) and
Ask about the club (questions about a club's history, answered only from its Wikipedia
article). Both share one limit of new AI answers per user per hour."""

from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.services import ask as ask_service
from app.services import club_ask
from app.services.ai import AIError, get_provider
from app.services.club_wiki import get_wiki
from app.services.football import get_football_service
from app.services.providers import ProviderError, ProviderNotFound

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


# -- Ask about the club ------------------------------------------------------------------

SOURCE_UNAVAILABLE = "The club's Wikipedia article or football data couldn't be loaded right now. Please try again shortly."


def _source_error(exc: ProviderError) -> JSONResponse:
    if isinstance(exc, ProviderNotFound):
        return JSONResponse(status_code=404, content={"detail": "That club wasn't found.", "code": "not_found"})
    return JSONResponse(status_code=503, content={"detail": SOURCE_UNAVAILABLE, "code": "source_unavailable"})


UNSUPPORTED = {
    "national": "Ask about the club works for clubs only for now.",
    "no_page": "This club isn't supported yet: we couldn't confirm its Wikipedia article.",
}


@router.get("/club/{team_id}", response_model=None)
async def club_info(
    team_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)
) -> dict[str, Any] | JSONResponse:
    """Whether the club is supported, its Wikipedia article and the suggested questions."""
    try:
        return await club_ask.club_info(get_football_service(), get_wiki(), team_id)
    except ProviderError as exc:
        return _source_error(exc)


@router.post("/club/{team_id}", response_model=None)
async def ask_club(
    request: AskRequest,
    team_id: int = Path(..., ge=1),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any] | JSONResponse:
    """A short answer from the club's Wikipedia article only, with the sections used and a
    link to the article. New answers count against the same hourly limit as Ask the match."""
    try:
        return await club_ask.ask_club(
            get_football_service(),
            get_wiki(),
            get_provider,
            team_id,
            request.question,
            request.lang,
            allow_ai_call=lambda: ai_limiter.allow(current_user["id"]),
        )
    except club_ask.Unsupported as exc:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"detail": UNSUPPORTED[exc.reason], "code": "unsupported"})
    except ask_service.RateLimited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="You've asked a lot of new questions this hour. Saved answers still work; try a new one later.",
        ) from None
    except ProviderError as exc:
        return _source_error(exc)
    except AIError as exc:
        logger.warning("Ask club: AI call failed [%s] %s", exc.code, exc)
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.public_message, "code": exc.code})
