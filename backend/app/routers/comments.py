"""Match comments: read, post, edit and delete (see services/comments.py)."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.services import comments
from app.services.football import get_football_service
from app.services.providers import ProviderError

router = APIRouter()
logger = logging.getLogger(__name__)

post_limiter = RateLimiter(1, 10)  # one comment every 10 seconds per user
edit_limiter = RateLimiter(30, 60)

_NOT_YOURS = "That comment wasn't found among yours."


class CommentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The real limit is checked after trimming, with a message written for people.
    body: str = Field(..., max_length=4 * comments.MAX_BODY)


def _clean(body: str) -> str:
    try:
        return comments.clean_body(body)
    except comments.CommentError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


def _unavailable(exc: Exception) -> HTTPException:
    logger.error("Comments error: %s", exc, exc_info=True)
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Comments aren't available right now. Please try again in a moment.",
    )


@router.get("/matches/{match_id}", status_code=status.HTTP_200_OK)
async def list_comments(
    match_id: int = Path(..., ge=1),
    sort: comments.Sort = "newest",
    limit: int = Query(20, ge=1, le=200),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """The two most liked comments, the first `limit` in the chosen order, and the total."""
    try:
        return await run_in_threadpool(comments.listing, match_id, current_user["id"], sort, limit)
    except Exception as exc:
        raise _unavailable(exc) from exc


@router.post("/matches/{match_id}", status_code=status.HTTP_201_CREATED)
async def post_comment(
    request: CommentIn, match_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)
) -> dict[str, Any]:
    """Post a comment, before, during or after the match. A refused comment doesn't count towards the limit."""
    body = _clean(request.body)
    if not post_limiter.allow(current_user["id"]):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="You can post one comment every 10 seconds. Try again in a moment."
        )
    try:
        match = await get_football_service().match(match_id)
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc
    try:
        return await run_in_threadpool(comments.create, current_user, match, body)
    except Exception as exc:
        raise _unavailable(exc) from exc


@router.patch("/{comment_id}", status_code=status.HTTP_200_OK)
async def edit_comment(
    request: CommentIn, comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)
) -> dict[str, Any]:
    """Change your own comment. The same rules apply to the new text."""
    body = _clean(request.body)
    if not edit_limiter.allow(current_user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many edits at once. Try again in a minute.")
    try:
        saved = await run_in_threadpool(comments.edit, current_user["id"], comment_id, body)
    except Exception as exc:
        raise _unavailable(exc) from exc
    if saved is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_NOT_YOURS)
    return saved


@router.delete("/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_comment(comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)) -> None:
    """Delete your own comment, with its likes and reports."""
    try:
        deleted = await run_in_threadpool(comments.delete, current_user["id"], comment_id)
    except Exception as exc:
        raise _unavailable(exc) from exc
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_NOT_YOURS)
