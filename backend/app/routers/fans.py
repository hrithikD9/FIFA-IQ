"""Fan cards (see services/fans.py). A card opened from a comment is GET /comments/{id}/author."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from starlette.concurrency import run_in_threadpool

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.services import fans
from app.services.football import get_football_service

router = APIRouter()
logger = logging.getLogger(__name__)

card_limiter = RateLimiter(30, 60)


async def open_card(viewer: dict[str, Any], **who: Any) -> dict[str, Any]:
    """The card, with each comment's match as "Barça vs Sevilla", or None if the match isn't in the cache."""
    if not card_limiter.allow(viewer["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many profiles at once. Try again in a minute.")
    try:
        card = await run_in_threadpool(fans.card, viewer, datetime.now(timezone.utc), **who)
        written = [c for c in (card["comments"]["top"], *card["comments"]["latest"]) if c] if "comments" in card else []
        ids = list({c["match_id"] for c in written})
        names = dict(zip(ids, await asyncio.gather(*(get_football_service().cached_match_name(i) for i in ids))))
    except fans.NoSuchFan as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This profile isn't available.") from exc
    except Exception as exc:
        logger.error("Fan card error: %s", exc, exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Profiles aren't available right now. Please try again in a moment."
        ) from exc
    for c in written:
        c["match"] = names[c.pop("match_id")]
    return card


@router.get("/{public_id}", status_code=status.HTTP_200_OK)
async def get_fan(public_id: UUID, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """The card of someone on the leaderboard, or your own (your public id is in GET /profile/). `league` is null for
    people off the leaderboard or under another name there. A profile hidden by a moderator has only `name` and `club_id`.
    Moderators also get `moderation`, for hiding the profile. The same 404 for an unknown id, a deleted account and
    someone who can't be opened."""
    return await open_card(current_user, public_id=str(public_id))
