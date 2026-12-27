"""Match rooms in Community, for admins (see services/community_matches.py). Read-only and closed are set as for every room, with
PUT /admin/community/rooms/{room_id}/state."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.core.security import forget_user
from app.routers.admin import verify_admin_user
from app.routers.community import Id, _error
from app.services import community_matches, roles
from app.services.football import get_football_service

router = APIRouter(dependencies=[Depends(verify_admin_user)])
logger = logging.getLogger(__name__)

ClubId = Annotated[int, Query(ge=1, lt=2**63)]


class MatchRoomIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    home_id: int = Field(..., ge=1, lt=2**63)
    away_id: int = Field(..., ge=1, lt=2**63)
    match_id: int | None = Field(None, ge=1, lt=2**63, description="The match that GET /next-match found, or")
    kickoff: datetime | None = Field(None, description="the kick-off with its time zone, if it found none.")


def _failed(exc: Exception, admin: dict[str, Any]) -> HTTPException:
    if isinstance(exc, roles.NotAnAdmin):
        forget_user(admin["id"])
        return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.")
    return _error(exc)


@router.get("/match-teams", status_code=status.HTTP_200_OK)
async def get_match_teams() -> dict[str, Any]:
    """Admins only: the clubs a match room can be made for, as in GET /teams: those in our team list, and those that are only in the
    Champions League (`league` says so)."""
    clubs = await community_matches.clubs(get_football_service())
    if not clubs:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="The list of clubs isn't available right now. Please try again in a minute.")
    return {"teams": sorted(clubs.values(), key=lambda c: (c["short_name"] or c["name"]).casefold())}


@router.get("/next-match", status_code=status.HTTP_200_OK)
async def get_next_match(home_id: ClubId, away_id: ClubId) -> dict[str, Any]:
    """Admins only: the next `match` between two clubs, or the one that is on now: `match_id`, `kickoff`, `competition`, and which club is at
    home. `time_known` is false while only its day is fixed. Null if the football data has none, and `answered` is false if it doesn't answer:
    then set the kick-off yourself."""
    try:
        match = await community_matches.next_match(get_football_service(), home_id, away_id)
    except Exception as exc:
        logger.info("Match rooms: no answer about the next match (%s)", type(exc).__name__)
        return {"match": None, "answered": False}
    return {"match": community_matches.as_shown(match) if match else None, "answered": True}


@router.post("/match-rooms", status_code=status.HTTP_201_CREATED)
async def create_match_room(request: MatchRoomIn, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Admins only: make the room of a match, which opens at once for everyone who can see Community. Fans of both clubs are invited, and
    General says it. With `match_id` it follows the football data, else it ends 3 and a half hours after the `kickoff`. One room per match
    (409). It is in the moderation log."""
    if request.home_id == request.away_id:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Choose two different clubs.")
    if (request.match_id is None) == (request.kickoff is None):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Choose a match, or set the kick-off.")
    svc = get_football_service()
    home_id, away_id, match = request.home_id, request.away_id, None
    try:
        clubs = await community_matches.clubs(svc)
        if request.kickoff is not None:
            kickoff = community_matches.checked_kickoff(request.kickoff)
        else:
            match = await community_matches.next_match(svc, home_id, away_id)
            if match is None or match["id"] != request.match_id:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The football data has changed. Look for the match again.")
            kickoff = community_matches._time(match["utc_date"])
            home_id, away_id = match["home_team"]["id"], match["away_team"]["id"]
        if home_id not in clubs or away_id not in clubs:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="One of these clubs isn't in the list.")
        return {"room_id": await run_in_threadpool(community_matches.create, admin["id"], clubs[home_id], clubs[away_id], kickoff, match)}
    except HTTPException:
        raise
    except community_matches.BadKickoff as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except Exception as exc:
        raise _failed(exc, admin) from exc


@router.delete("/match-rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_match_room(room_id: Id, admin: dict[str, Any] = Depends(verify_admin_user)) -> None:
    """Admins only: delete a match room that was made by mistake, at once, with its messages, its invitations and the message in General. Who
    has answered isn't asked again if you make it once more. It is in the moderation log."""
    try:
        community_matches.delete(admin["id"], room_id)
    except Exception as exc:
        raise _failed(exc, admin) from exc
