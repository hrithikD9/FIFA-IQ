"""Moderating Community (see services/community_moderation.py), for moderators and admins who can see it; the overview and
the requests for rooms are for admins."""

from __future__ import annotations

import logging
from typing import Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.core.security import forget_user
from app.routers import admin
from app.routers.admin import MuteIn, verify_admin_user, verify_moderator
from app.routers.community import Id, _clubs, _error, community_user
from app.services import account_notices, community_invites, community_moderation, community_requests, mutes, roles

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
    room but match rooms that are over. `members` is null where everyone is in it, and `online` in the first minute after a start.
    A match room has the fields of GET /community, `followed` (whether the football data knows the match), and how many people were
    `invited` to it, `joined` and answered `not_now`. `invitations`: how many people were invited to their favourite club's room, and how many answered with Join and Not now."""
    try:
        overview = await run_in_threadpool(community_moderation.overview, clubs, admin._list_all_users)
        return {**overview, "invitations": await run_in_threadpool(community_invites.numbers)}
    except Exception as exc:
        raise _refused(exc) from exc


@router.get("/requests", status_code=status.HTTP_200_OK, dependencies=[Depends(verify_admin_user)])
def get_requests() -> dict[str, Any]:
    """Admins only: each club that people ask a room for, with its `key` (see PUT), and how many asked and when, never who.
    The admin page asks once a minute, so it is apart from the overview, which is much more work."""
    try:
        return {"requests": community_requests.overview()}
    except Exception as exc:
        raise _refused(exc) from exc


class DecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(..., max_length=500, description="The club's `key` in GET /requests.")
    decision: community_requests.Decision
    name: str | None = Field(None, max_length=4 * community_requests.MAX_NAME, description="To approve: what the room is called, if not its `name` in GET /requests.")


@router.put("/requests", status_code=status.HTTP_200_OK)
async def decide_requests(request: DecisionIn, after: BackgroundTasks, admin_user: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Admins only: approve or decline all requests for a club. Approving makes its room and returns the `room_id`; nobody is
    put into it. If a club of that name has a room or is in our team list, nothing changes (409). Everyone who asked gets a notice."""
    try:
        name = community_requests.clean_name(request.name) if request.name is not None else None
        done = await run_in_threadpool(community_requests.decide, admin_user["id"], request.key, request.decision, name, await _clubs())
    except community_requests.BadName as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except community_requests.NoSuchRequest as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nobody asks for this club any more, or another admin has decided.") from exc
    except roles.NotAnAdmin as exc:
        forget_user(admin_user["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except Exception as exc:
        raise _refused(exc) from exc
    after.add_task(community_requests.tell, done, admin._list_all_users)
    return {"room_id": done["room_id"]}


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
