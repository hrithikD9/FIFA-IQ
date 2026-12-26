"""Your profile: details, photo, leaderboard visibility, and deleting your account."""

from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.core.security import forget_user, get_current_user
from app.services import comments, community, league, profiles

router = APIRouter()
logger = logging.getLogger(__name__)

_UNAVAILABLE = "Profiles aren't available right now. Please try again in a moment."


class ProfileUpdate(BaseModel):
    """Only the fields sent are changed. Limits are checked again in the service and the database."""

    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(default=None, max_length=200)
    bio: str | None = Field(default=None, max_length=1000)
    leaderboard_name: str | None = Field(default=None, max_length=200)
    show_on_leaderboard: bool | None = None
    custom_avatar_url: str | None = Field(default=None, max_length=1000)


class DeleteAccount(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: Literal["DELETE"]


async def _update_comments(user: dict[str, Any], profile: dict[str, Any]) -> None:
    """Show the new name or photo on the user's comments. The profile is already saved, so a failure is only logged."""
    try:
        await run_in_threadpool(comments.update_author, user, profile)
    except Exception as exc:
        logger.warning("Comments keep the old name or photo of user %s: %r", user["id"], exc)


def _unavailable(exc: Exception) -> HTTPException:
    logger.error("Profile error: %s", exc, exc_info=True)
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=_UNAVAILABLE)


@router.get("/", status_code=status.HTTP_200_OK)
async def get_profile(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    try:
        row = await run_in_threadpool(profiles.get_or_create, current_user)
    except Exception as exc:
        raise _unavailable(exc) from exc
    return profiles.view(current_user, row)


@router.get("/role", status_code=status.HTTP_200_OK)
async def get_role(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Your role (`admin`, `moderator` or `user`), whether you may moderate comments, and whether you can see Community.
    The app shows its moderator tools and the Community page from this."""
    try:
        sees_community = await run_in_threadpool(community.can_see, current_user)
    except Exception as exc:  # the roles still count
        logger.warning("Who can see Community isn't known (%s: %s)", type(exc).__name__, exc)
        sees_community = False
    return {"role": profiles.role(current_user), "can_moderate": profiles.can_moderate(current_user), "community": sees_community}


@router.patch("/", status_code=status.HTTP_200_OK)
async def update_profile(body: ProfileUpdate, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Nothing to update.")
    try:
        result = await run_in_threadpool(profiles.update, current_user, changes)
    except profiles.ProfileError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except Exception as exc:
        raise _unavailable(exc) from exc
    forget_user(current_user["id"])  # the next request sees the new metadata
    league.forget_names()  # the leaderboard shows the new name and visibility at once
    if changes.keys() & {"full_name", "custom_avatar_url"}:
        await _update_comments(current_user, result)
    return result


@router.delete("/avatar", status_code=status.HTTP_200_OK)
async def remove_avatar(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    try:
        result = await run_in_threadpool(profiles.update, current_user, {"custom_avatar_url": None})
    except Exception as exc:
        raise _unavailable(exc) from exc
    forget_user(current_user["id"])
    league.forget_names()
    await _update_comments(current_user, result)
    return result


@router.delete("/", status_code=status.HTTP_200_OK)
async def delete_account(body: DeleteAccount, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Delete your own data and login. Type DELETE to confirm. Admin accounts can't delete themselves."""
    if profiles.is_admin(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin accounts can't be deleted here. Ask another admin to remove the admin role first.",
        )
    try:
        await run_in_threadpool(profiles.delete_account, current_user)
    except Exception as exc:
        logger.error("Account deletion failed: %s", exc, exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Your account couldn't be fully deleted right now. Please try again.",
        ) from exc
    forget_user(current_user["id"])
    league.forget_names()
    return {"deleted": True}
