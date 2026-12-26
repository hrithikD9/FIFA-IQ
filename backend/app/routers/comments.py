"""Match comments: read, post, edit, delete, like and report (see services/comments.py)."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Query, status
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.core.rate_limit import RateLimiter
from app.core.security import forget_user, get_current_user
from app.routers.fans import open_card
from app.services import comments, like_notifications, moderation, reply_notifications
from app.services.football import get_football_service
from app.services.providers import ProviderError

router = APIRouter()
logger = logging.getLogger(__name__)

post_limiter = RateLimiter(1, 10)  # one comment every 10 seconds per user
edit_limiter = RateLimiter(30, 60)
like_limiter = RateLimiter(30, 60)  # likes and unlikes together
report_limiter = RateLimiter(30, 60)

_NOT_YOURS = "That comment wasn't found among yours."
_GONE = "That comment is no longer there."


class CommentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The real limit is checked after trimming, with a message written for people.
    body: str = Field(..., max_length=4 * comments.MAX_BODY)


class PostIn(CommentIn):
    reply_to: int | None = Field(None, ge=1, description="The comment or reply this answers.")


class Refused(BaseModel):
    detail: str


class TextRefused(BaseModel):
    """A message to show, or FastAPI's list of errors when the request itself is malformed."""

    detail: str | list[dict[str, Any]]


# Shown in the API docs.
_TOO_MANY: dict[int | str, dict[str, Any]] = {429: {"model": Refused, "description": "Too many requests from this user; try again shortly"}}
_TEXT: dict[int | str, dict[str, Any]] = {
    422: {"model": TextRefused, "description": "The comment is empty, over 500 characters or has a blocked word, or the request is malformed"}
}

_MUTED: dict[int | str, dict[str, Any]] = {403: {"model": Refused, "description": "A moderator has paused your commenting for a while"}}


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


async def _refuse_muted(user_id: str) -> None:
    try:
        await run_in_threadpool(moderation.refuse_muted, user_id)
    except moderation.Muted as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except Exception as exc:
        raise _unavailable(exc) from exc


@router.get("/matches/{match_id}", status_code=status.HTTP_200_OK)
async def list_comments(
    match_id: int = Path(..., ge=1),
    sort: comments.Sort = "newest",
    limit: int = Query(20, ge=1, le=200),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """The two most liked comments, the first `limit` in the chosen order, and the total. Without replies,
    but with each comment's `reply_count`. `can_moderate`: whether you may remove other people's comments.
    `muted_until`: when a moderator's pause on your commenting ends, or null. Moderators also get each comment's
    `author_mute`: the `id` and `muted_until` of its author's mute, or null. So do the replies."""
    try:
        return await run_in_threadpool(comments.listing, match_id, current_user, sort, limit)
    except Exception as exc:
        raise _unavailable(exc) from exc


@router.get("/{comment_id}/replies", status_code=status.HTTP_200_OK)
async def list_replies(comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """The latest 200 replies to a comment, oldest first, and the total."""
    try:
        return await run_in_threadpool(comments.replies, comment_id, current_user)
    except comments.NoSuchComment as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_GONE) from exc
    except Exception as exc:
        raise _unavailable(exc) from exc


@router.get("/{comment_id}/author", status_code=status.HTTP_200_OK, responses=_TOO_MANY)
async def comment_author(comment_id: int = Path(..., ge=1, lt=2**63), current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """The fan card of a comment's or reply's author (see GET /fans/{public_id}). The same 404 if you can't see the comment."""
    return await open_card(current_user, comment_id=comment_id)


@router.post("/matches/{match_id}", status_code=status.HTTP_201_CREATED, responses={**_MUTED, **_TEXT, **_TOO_MANY})
async def post_comment(
    request: PostIn, after: BackgroundTasks, match_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)
) -> dict[str, Any]:
    """Post a comment, before, during or after the match, or a reply with `reply_to`. An answer to a reply goes
    under the same comment: replies are one level deep. The authors of both get a notification. A refused comment doesn't count towards
    the limit."""
    body = _clean(request.body)
    await _refuse_muted(current_user["id"])
    if not post_limiter.allow(current_user["id"]):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="You can post one comment every 10 seconds. Try again in a moment."
        )
    try:
        match = await get_football_service().match(match_id)
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc
    try:
        saved = await run_in_threadpool(comments.create, current_user, match, body, request.reply_to)
    except comments.NoSuchComment as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_GONE) from exc
    except Exception as exc:
        raise _unavailable(exc) from exc
    if saved["parent_id"]:
        after.add_task(reply_notifications.notify, saved["id"], match)
    return saved


@router.patch("/{comment_id}", status_code=status.HTTP_200_OK, responses={**_MUTED, **_TEXT, **_TOO_MANY})
async def edit_comment(
    request: CommentIn, comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)
) -> dict[str, Any]:
    """Change your own comment. The same rules apply to the new text."""
    body = _clean(request.body)
    await _refuse_muted(current_user["id"])
    if not edit_limiter.allow(current_user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many edits at once. Try again in a minute.")
    try:
        saved = await run_in_threadpool(comments.edit, current_user, comment_id, body)
    except Exception as exc:
        raise _unavailable(exc) from exc
    if saved is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_NOT_YOURS)
    return saved


@router.delete("/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_comment(comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)) -> None:
    """Delete your own comment, with its replies, likes and reports."""
    try:
        deleted = await run_in_threadpool(comments.delete, current_user["id"], comment_id)
    except Exception as exc:
        raise _unavailable(exc) from exc
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_NOT_YOURS)


@router.put("/my-club", status_code=status.HTTP_204_NO_CONTENT, responses=_TOO_MANY)
async def update_my_club(current_user: dict[str, Any] = Depends(get_current_user)) -> None:
    """Show your favourite club on your earlier comments, after changing it. Takes no input: the club comes from your account."""
    if not edit_limiter.allow(current_user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many edits at once. Try again in a minute.")
    forget_user(current_user["id"])  # so the next comment has the new club too
    try:
        await run_in_threadpool(comments.update_club, current_user["id"])
    except Exception as exc:
        raise _unavailable(exc) from exc


async def _set_like(user: dict[str, Any], comment_id: int, liked: bool) -> dict[str, Any]:
    if not like_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many likes at once. Try again in a minute.")
    try:
        return await run_in_threadpool(comments.set_like, user, comment_id, liked)
    except comments.OwnComment as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can't like your own comment.") from exc
    except comments.NoSuchComment as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_GONE) from exc
    except Exception as exc:
        raise _unavailable(exc) from exc


@router.put(
    "/{comment_id}/like",
    status_code=status.HTTP_200_OK,
    responses={403: {"model": Refused, "description": "It is your own comment"}, **_TOO_MANY},
)
async def like_comment(
    after: BackgroundTasks, comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)
) -> dict[str, Any]:
    """Like someone else's comment. Liking it again changes nothing. The author gets a notification."""
    result = await _set_like(current_user, comment_id, True)
    after.add_task(like_notifications.notify, get_football_service(), comment_id, current_user)
    return result


@router.delete("/{comment_id}/like", status_code=status.HTTP_200_OK, responses=_TOO_MANY)
async def unlike_comment(comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Take your like back."""
    return await _set_like(current_user, comment_id, False)


@router.post("/{comment_id}/report", status_code=status.HTTP_204_NO_CONTENT, responses=_TOO_MANY)
async def report_comment(comment_id: int = Path(..., ge=1), current_user: dict[str, Any] = Depends(get_current_user)) -> None:
    """Report a comment to the admins. Reporting it again changes nothing."""
    if not report_limiter.allow(current_user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many reports at once. Try again in a minute.")
    try:
        await run_in_threadpool(comments.report, current_user, comment_id)
    except comments.NoSuchComment as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_GONE) from exc
    except Exception as exc:
        raise _unavailable(exc) from exc
