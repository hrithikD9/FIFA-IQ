"""Moderating Community (see services/community_moderation.py), for moderators and admins who can see it; the overview is for admins."""

from __future__ import annotations

import logging
from typing import Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.routers import admin
from app.routers.admin import MuteIn, verify_admin_user, verify_moderator
from app.routers.community import Id, _clubs, _error, community_user
from app.services import account_notices, community_moderation, mutes

router = APIRouter()
logger = logging.getLogger(__name__)


def community_moderator(moderator: dict[str, Any] = Depends(verify_moderator)) -> dict[str, Any]:
    """While only admins can see Community, moderators get its "not available" here too."""
    return community_user(moderator)


async def club_names() -> dict[int, str]:
    """What the rooms of the clubs in our team list are called. Moderating also works without football data."""
    try:
        return {c["id"]: c["short_name"] or c["name"] for c in await _clubs()}
    except Exception as exc:
        logger.warning("Community moderation: no club names (%s: %s)", type(exc).__name__, exc)
        return {}


Moderator = Annotated[dict[str, Any], Depends(community_moderator)]
Clubs = Annotated[dict[int, str], Depends(club_names)]


def _refused(exc: Exception) -> HTTPException:
    if isinstance(exc, community_moderation.OwnMessage):
        return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can't moderate your own messages. Another moderator or an admin decides.")
    if isinstance(exc, community_moderation.AdminsOnly):
        return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only admins can close a room or open a closed one.")
    if isinstance(exc, mutes.MuteError):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    return _error(exc)


@router.get("", status_code=status.HTTP_200_OK, dependencies=[Depends(verify_admin_user)])
async def get_community(clubs: Clubs) -> dict[str, Any]:
    """Admins only: who can see Community (`visible_to`, change it with PUT), how many `people` that is for each choice, and every
    room but match rooms that are over. `members` is null where everyone is in it, and `online` in the first minute after a start."""
    try:
        return await run_in_threadpool(community_moderation.overview, clubs, admin._list_all_users)
    except Exception as exc:
        raise _refused(exc) from exc


@router.get("/reported", status_code=status.HTTP_200_OK)
async def get_reported_messages(moderator: Moderator, clubs: Clubs) -> dict[str, Any]:
    """Up to 100 reported messages with their `room_id` and `room_name`: hidden ones first, then the latest reported. Never who
    reported them. Moderators who aren't admins don't get their own. The other fields are those of GET /admin/comments/reported."""
    try:
        return {"messages": await run_in_threadpool(community_moderation.reported, moderator, clubs, admin._list_all_users)}
    except Exception as exc:
        raise _refused(exc) from exc


@router.delete("/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_message(message_id: Id, moderator: Moderator, clubs: Clubs, after: BackgroundTasks) -> None:
    """Remove anyone's message, with its reactions and reports. It disappears from open pages. Its author gets a notice."""
    try:
        message, room_name = community_moderation.remove(moderator, message_id, clubs)
    except Exception as exc:
        raise _refused(exc) from exc
    if message["user_id"] not in (None, moderator["id"]):  # None: the app's own message
        after.add_task(account_notices.message_removed, message, room_name)


@router.delete("/messages/{message_id}/reports", status_code=status.HTTP_204_NO_CONTENT)
def clear_message_reports(message_id: Id, moderator: Moderator, clubs: Clubs) -> None:
    """Keep a reported message: clears its reports, which also shows it again if it was hidden. It can be reported again."""
    try:
        community_moderation.keep(moderator, message_id, clubs)
    except Exception as exc:
        raise _refused(exc) from exc


@router.put("/messages/{message_id}/mute", status_code=status.HTTP_200_OK)
def mute_message_author(message_id: Id, request: MuteIn, moderator: Moderator, clubs: Clubs, after: BackgroundTasks) -> dict[str, Any]:
    """Mute the message's author, in Community and in the comments: the same mute, rules and answer as PUT /admin/comments/{comment_id}/mute."""
    try:
        done = community_moderation.mute(moderator, message_id, request.hours, clubs)
    except Exception as exc:
        raise _refused(exc) from exc
    if done["before"]:
        after.add_task(account_notices.mute_changed, done["message"]["user_id"], request.hours, done["muted_until"])
    else:
        after.add_task(account_notices.muted_for_message, done["message"], request.hours, done["muted_until"])
    return {"id": done["id"], "muted_until": done["muted_until"]}


class RoomStateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    state: community_moderation.State = Field(..., description="`closed`, and any change of a closed room, only by admins.")


@router.put("/rooms/{room_id}/state", status_code=status.HTTP_200_OK)
def set_room_state(room_id: Id, request: RoomStateIn, moderator: Moderator, clubs: Clubs) -> dict[str, Any]:
    """Make a room read-only (nobody writes or reacts), open it again, or close it. Everyone in it sees it at once."""
    try:
        community_moderation.set_state(moderator, room_id, request.state, clubs)
    except Exception as exc:
        raise _refused(exc) from exc
    return {"state": request.state}
