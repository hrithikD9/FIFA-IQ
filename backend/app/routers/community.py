"""Community: chat rooms (see services/community.py). Who can see it is set with PUT /admin/community."""

from __future__ import annotations

import logging
from typing import Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Query, status
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.routers.fans import open_card
from app.services import community, community_invites, community_requests, emoji as emoji_list, moderation
from app.services.football import get_football_service

router = APIRouter()
logger = logging.getLogger(__name__)

pace_limiter = RateLimiter(1, 3)  # one message every 3 seconds per user,
post_limiter = RateLimiter(10, 60)  # and at most 10 a minute
member_limiter = RateLimiter(12, 600)  # joining and leaving together: everyone in a room reconnects when someone leaves
react_limiter = RateLimiter(30, 60)  # giving and taking back together, as likes on comments
people_limiter = RateLimiter(30, 60)
report_limiter = RateLimiter(30, 60)
read_limiter = RateLimiter(60, 60)  # marking rooms as read; a page does it about once a minute
typing_limiter = RateLimiter(30, 60)  # a page says it every 3 seconds
request_limiter = RateLimiter(10, 600)  # asking for a club and taking it back together; how many are saved a day: community_requests.A_DAY

Id = Annotated[int, Path(ge=1, lt=2**63)]
Emoji = Annotated[str, Path(max_length=16, description="An emoji, or `ball`, `fire`, `clap`, `laugh` or `wow`, as in `reactions`.")]


class MessageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The real limit is checked after trimming, with a message written for people.
    body: str = Field(..., max_length=4 * community.MAX_BODY)
    mentions: list[Annotated[str, Field(max_length=32)]] = Field(
        [], max_length=community.MOST_MENTIONS, description="The `key` (GET /rooms/{room_id}/people) of each person it mentions, in order. `body` has the character U+FFFC for each."
    )


class ReadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message_id: int = Field(..., ge=0, lt=2**63, description="The newest message that was shown, 0 if there was none.")


class RequestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., max_length=4 * community_requests.MAX_NAME)  # as above


class InvitationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    club_id: int = Field(..., ge=1, lt=2**63)
    answer: community_invites.Answer
    leave: int | None = Field(None, ge=1, lt=2**63, description="With `join`: a room to leave first, for who is in 3 already.")


class MatchInvitationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer: community_invites.Answer


class Answer(BaseModel):
    detail: str


_NO_ROOM: dict[int | str, dict[str, Any]] = {404: {"model": Answer, "description": "No such room, or Community isn't open to you"}}
_REFUSED: dict[int | str, dict[str, Any]] = {409: {"model": Answer, "description": "The room is closed or read-only, you aren't in it, or you are in 3 already"}}
_NO_MESSAGE: dict[int | str, dict[str, Any]] = {404: {"model": Answer, "description": "No such message, or Community isn't open to you"}}
_TOO_MANY: dict[int | str, dict[str, Any]] = {429: {"model": Answer, "description": "Too many requests from this user; try again shortly"}}
_NO_EMOJI: dict[int | str, dict[str, Any]] = {422: {"model": Answer, "description": "Not an emoji, or one that is left out"}}
_NO_REQUEST: dict[int | str, dict[str, Any]] = {404: {"model": Answer, "description": "No such request of yours, or Community isn't open to you"}}
_MUTED: dict[int | str, dict[str, Any]] = {403: {"model": Answer, "description": "A moderator has paused your commenting, which includes messages"}}


def _error(exc: Exception) -> HTTPException:
    """The answer for whatever went wrong in services/community.py."""
    if isinstance(exc, community.NoSuchRoom):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That room isn't there.")
    if isinstance(exc, community.NoSuchMessage):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That message is no longer there.")
    if isinstance(exc, community_requests.NoSuchRequest):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That request is no longer there.")
    if isinstance(exc, community_invites.NoInvitation):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That invitation is no longer there.")
    if isinstance(exc, community_requests.DailyLimit):
        detail = f"You can ask for {community_requests.A_DAY} clubs a day. Try again tomorrow."
        return HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=detail)
    if isinstance(exc, community.Refused):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    if isinstance(exc, moderation.Muted):
        return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    logger.error("Community error: %s", exc, exc_info=True)
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Community isn't available right now. Please try again in a moment.")


def community_user(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Only people who can see Community. Runs before anything about a room is looked up or checked, so everyone else
    gets this one answer from every route here."""
    try:
        allowed = community.can_see(current_user)
    except Exception as exc:
        raise _error(exc) from exc
    if not allowed:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Community isn't available.")
    return current_user


User = Annotated[dict[str, Any], Depends(community_user)]


def typing_user(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """The same, without asking the database each time while someone types."""
    return current_user if community.typing_lately(current_user["id"]) else community_user(current_user)


@router.get("", status_code=status.HTTP_200_OK, responses=_NO_ROOM)
async def list_rooms(user: User, search: Annotated[str | None, Query(max_length=60)] = None) -> dict[str, Any]:
    """The rooms: General, match rooms, and club rooms that you are in, that have members or that are your favourite club's.
    Admins also get every closed room. With `search`: up to 20 club rooms by name instead. An `id` of null: the club has no
    room yet, see POST /clubs/{club_id}. A club in our team list has a `club_id` and no `name`.

    Call it once a minute from an open page: it counts you as online for two. `online` is null in the first minute after a
    start. `last_message_id` tells whether a live message was missed, and `channel` is where to listen, or null. `unread`, without
    `search`: how many messages by others came since you last read the room, 10 for more than 9. In General from when you first
    opened it, in a club room from when you joined it. `typing`, without `search`: whether to call POST /rooms/{room_id}/typing, and `mentions`: whether people can be mentioned. `you`:
    your own key in live messages of the room, instead of your id.

    Of a match room: `match`, the clubs (`home`, `away`) and the `competition`, `kickoff`, and once it has ended `ended_at`, `end_reason`
    (`finished`, `postponed`, `cancelled`, or `time` if nobody said when the match was over) and when it is deleted, `deleted_at`.

    Without `search` also `requests`, your own open requests for a room (see POST /requests), and `left_out`: the emoji that can't
    be a reaction, in any skin tone."""
    try:
        if search is not None:
            return {"rooms": await run_in_threadpool(community.search, user, search, await _clubs())}
        rooms = await run_in_threadpool(community.rooms, user)
        requests = await run_in_threadpool(community_requests.open_of, user["id"])
        return {"rooms": rooms, "requests": requests, "left_out": emoji_list.LEFT_OUT}
    except Exception as exc:
        raise _error(exc) from exc


async def _clubs() -> list[dict[str, Any]]:
    """The clubs in our team list, which also has national teams."""
    return [t for t in await get_football_service().onboarding_catalog() if t["league"] != "International"]


@router.post("/clubs/{club_id}", status_code=status.HTTP_200_OK, responses={**_NO_ROOM, **_REFUSED})
async def open_club_room(club_id: Id, user: User) -> dict[str, Any]:
    """The room of a club in our team list; it is made if it doesn't exist yet. You don't join it."""
    try:
        try:
            return await run_in_threadpool(community.club_room, user, club_id)
        except community.NoSuchRoom:
            if club_id not in {c["id"] for c in await _clubs()}:
                raise
            await run_in_threadpool(community.create_club_room, club_id)
            return await run_in_threadpool(community.club_room, user, club_id)
    except Exception as exc:
        raise _error(exc) from exc


def _limit_requests(user: dict[str, Any]) -> None:
    if not request_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many requests at once. Try again in a few minutes.")


@router.post("/requests", status_code=status.HTTP_200_OK, responses={**_NO_ROOM, **_REFUSED, **_MUTED, **_TOO_MANY})
async def request_room(request: RequestIn, user: User) -> dict[str, Any]:
    """Ask for a room for a club that isn't in our team list. Returns your new `request`. If the club has a room or is in the
    list, nothing is saved: `request` is null, and `rooms` has it, as in the list of rooms. At most 3 new requests a day."""
    try:
        name = community_requests.clean_name(request.name)
    except community_requests.BadName as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    _limit_requests(user)
    try:
        await run_in_threadpool(moderation.refuse_muted, user["id"])
        return await run_in_threadpool(community_requests.ask, user, name, await _clubs())
    except Exception as exc:
        raise _error(exc) from exc


@router.delete("/requests/{request_id}", status_code=status.HTTP_204_NO_CONTENT, responses={**_NO_REQUEST, **_TOO_MANY})
async def take_request_back(request_id: Id, user: User) -> None:
    """Take back your own open request."""
    _limit_requests(user)
    try:
        await run_in_threadpool(community_requests.take_back, user["id"], request_id)
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/invitation", status_code=status.HTTP_200_OK, responses=_NO_ROOM)
async def get_invitation(user: User, club_id: Annotated[int | None, Query(ge=1, lt=2**63)] = None, picked: bool = False, talking: bool = False) -> dict[str, Any]:
    """What to ask or tell you when a page opens. Ask once per page; it doesn't count you as online.

    `invitation`: your open invitation to the room of `club_id`, or null. If that is your favourite club and you had none yet, you
    get it now: always while Community is open to everyone, before that only with `picked`, right after you chose the club.
    `club` is as in GET /teams, and `leave` your 3 rooms if you must leave one of them to join.

    `match_invitation`: the room of your favourite club's next match, if you were asked and haven't answered yet, or null. Answer it with
    PUT /rooms/{room_id}/invitation. `home` and `away` are the clubs.

    `talking`: as in GET /unread.

    `hello`: at most once in 24 hours, the room of yours with the most `others` online, if they are 3 or more. Else null, also with
    an invitation or with anything in `talking`.

    `unread` and `unread_room`: as in GET /unread."""
    try:
        clubs = {c["id"]: c for c in await _clubs()}
        return await run_in_threadpool(community_invites.on_open, user, club_id, picked, clubs, talking)
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/unread", status_code=status.HTTP_200_OK, responses=_NO_ROOM)
async def get_unread(user: User, talking: bool = False) -> dict[str, Any]:
    """How many messages you haven't read in General, match rooms and the club rooms you are in, for the button on other pages; at most 10 are
    counted per room, and General and match rooms only from when you first opened them. `unread_room`: the room, if they are all in one. For when someone returns to a page that is open already, at
    most once a minute. It doesn't count you as online.

    `talking`: General, those of your club rooms and the match rooms you have opened where others have written in the last 24 hours and since you were last told, each with its `room_id` and
    `name`. Only if you ask for it: every message is told once, to all your devices together. A page asks every 15 minutes."""
    try:
        clubs = {c["id"]: c for c in await _clubs()} if talking else {}
        told = await run_in_threadpool(community_invites.talking, user["id"], clubs) if talking else []
        return {**await run_in_threadpool(community.unread_total, user["id"]), "talking": told}
    except Exception as exc:
        raise _error(exc) from exc


@router.put("/invitation", status_code=status.HTTP_200_OK, responses={**_NO_ROOM, **_REFUSED, **_TOO_MANY})
async def answer_invitation(request: InvitationIn, user: User) -> dict[str, Any]:
    """Answer your invitation to a club's room, which closes the question and the notification everywhere. `join` returns the `room`
    you are in now, `not_now` null."""
    _limit_membership(user)
    try:
        return {"room": await run_in_threadpool(community_invites.answer, user, request.club_id, request.answer, request.leave)}
    except Exception as exc:
        raise _error(exc) from exc


@router.put("/rooms/{room_id}/invitation", status_code=status.HTTP_204_NO_CONTENT, responses={**_NO_ROOM, **_REFUSED, **_TOO_MANY})
async def answer_match_invitation(room_id: Id, request: MatchInvitationIn, user: User) -> None:
    """Answer your invitation to a match room, which closes the question and the notification everywhere. You aren't asked again for this
    match. Opening the room, for which you needn't be invited, is the same as `join`. Without an invitation this changes nothing."""
    _limit_membership(user)
    try:
        await run_in_threadpool(community_invites.answer_match, user["id"], room_id, request.answer)
    except Exception as exc:
        raise _error(exc) from exc


def _limit_membership(user: dict[str, Any]) -> None:
    if not member_limiter.allow(user["id"]):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="You joined and left rooms many times. Try again in a few minutes."
        )


@router.put("/rooms/{room_id}/membership", status_code=status.HTTP_200_OK, responses={**_NO_ROOM, **_REFUSED, **_TOO_MANY})
async def join_room(room_id: Id, user: User, after: BackgroundTasks) -> dict[str, Any]:
    """Join a club room, at most 3. Returns the room, with its `channel`. Joining it again changes nothing."""
    _limit_membership(user)
    try:
        room = await run_in_threadpool(community.join, user, room_id)
    except Exception as exc:
        raise _error(exc) from exc
    after.add_task(community_invites.joined, user, room)
    return room


@router.delete("/rooms/{room_id}/membership", status_code=status.HTTP_204_NO_CONTENT, responses={**_NO_ROOM, **_TOO_MANY})
async def leave_room(room_id: Id, user: User) -> None:
    """Leave a club room. Leaving one you aren't in changes nothing."""
    _limit_membership(user)
    try:
        await run_in_threadpool(community.leave, user["id"], room_id)
    except Exception as exc:
        raise _error(exc) from exc


@router.put("/rooms/{room_id}/read", status_code=status.HTTP_204_NO_CONTENT, responses={**_NO_ROOM, **_TOO_MANY})
async def mark_read(request: ReadIn, room_id: Id, user: User) -> None:
    """You have seen this room up to this message, on all your devices. An older message, or a club room that you aren't in,
    changes nothing."""
    if not read_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many requests at once. Try again in a minute.")
    try:
        await run_in_threadpool(community.mark_read, user["id"], room_id, request.message_id)
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/rooms/{room_id}/messages", status_code=status.HTTP_200_OK, responses={**_NO_ROOM, **_REFUSED})
async def list_messages(room_id: Id, user: User, before: Annotated[int | None, Query(ge=1, lt=2**63)] = None) -> dict[str, Any]:
    """The room and its latest 50 messages, or the 50 before a message, newest first. `more`: whether to ask for older ones.
    `app`: null, or for a message by the app itself the `room_id` it links to; nobody can react to it, report it or open its author.
    `muted_until`: when a moderator's pause on your commenting ends, or null. You needn't be in a club room to read it, but
    without joining there is no `channel`.

    `mentions`: the people that `body` names, as they are called now: the `n`-th from `start` to `end`, in UTF-16 units.

    `reactions`: how many people gave each one, never who. `my_reactions`: your own, at most one. For moderators, else null:
    `hidden_reports`, the number of reports on a message that they have hidden from others, and `author_mute`, the `id` and
    `muted_until` of the author's mute."""
    try:
        return await run_in_threadpool(community.messages, user, room_id, before)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/rooms/{room_id}/messages", status_code=status.HTTP_201_CREATED, responses={**_MUTED, **_NO_ROOM, **_REFUSED, **_TOO_MANY})
async def post_message(request: MessageIn, room_id: Id, user: User) -> dict[str, Any]:
    """Write in a room. The word filter and mutes are those of match comments. A refused text doesn't count towards the limits.
    Each person in `mentions` gets a notification, if they can see the room and haven't switched that off."""
    try:
        body = community.clean_body(request.body, len(request.mentions))
    except community.MessageError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    try:
        await run_in_threadpool(moderation.refuse_muted, user["id"])
    except Exception as exc:
        raise _error(exc) from exc
    if not pace_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="You can send one message every 3 seconds.")
    if not post_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="You can send 10 messages a minute. Try again in a moment.")
    try:
        clubs = {c["id"]: c["short_name"] or c["name"] for c in await _clubs()} if request.mentions else {}
        return await run_in_threadpool(community.post, user, room_id, body, request.mentions, clubs)
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/rooms/{room_id}/people", status_code=status.HTTP_200_OK, responses={**_NO_ROOM, **_REFUSED, **_TOO_MANY})
async def list_people(room_id: Id, user: User) -> dict[str, Any]:
    """Who you can mention in a room where you can write: the 100 others who wrote there last, in the last 30 days, never its
    members. Hidden profiles aren't in it. Each has a `key` for POST /rooms/{room_id}/messages, `name`, `avatar` and `club_id`."""
    if not people_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many requests at once. Try again in a minute.")
    try:
        return {"people": await run_in_threadpool(community.people, user, room_id)}
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/rooms/{room_id}/typing", status_code=status.HTTP_204_NO_CONTENT, responses={**_MUTED, **_NO_ROOM, **_REFUSED, **_TOO_MANY})
async def say_typing(room_id: Id, user: Annotated[dict[str, Any], Depends(typing_user)]) -> None:
    """You are typing a message in this room: call it every 3 seconds while you do. The others who listen see your name for a few
    seconds. It isn't stored. In a room with nobody else or more than 20 people online nothing is sent."""
    if not typing_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many requests at once. Try again in a minute.")
    try:
        await run_in_threadpool(community.typing, user, room_id)
    except Exception as exc:
        raise _error(exc) from exc


@router.delete("/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT, responses=_NO_ROOM)
async def delete_message(message_id: Id, user: User) -> None:
    """Delete your own message."""
    try:
        deleted = await run_in_threadpool(community.delete, user["id"], message_id)
    except Exception as exc:
        raise _error(exc) from exc
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That message wasn't found among yours.")


async def _set_reaction(user: dict[str, Any], message_id: int, emoji: str, on: bool) -> dict[str, Any]:
    if not react_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many reactions at once. Try again in a minute.")
    try:
        if on:
            await run_in_threadpool(moderation.refuse_muted, user["id"])
        return await run_in_threadpool(community.set_reaction, user, message_id, emoji, on)
    except Exception as exc:
        raise _error(exc) from exc


@router.put("/messages/{message_id}/reactions/{emoji}", status_code=status.HTTP_200_OK, responses={**_MUTED, **_NO_MESSAGE, **_REFUSED, **_NO_EMOJI, **_TOO_MANY})
async def react(message_id: Id, emoji: Emoji, user: User) -> dict[str, Any]:
    """React to someone else's message. A person has one reaction per message: this one replaces any other. Doing it again
    changes nothing. Returns the message's `reactions`. In a club room only after joining it."""
    saved = emoji_list.reaction(emoji)
    if saved is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="That emoji can’t be used as a reaction.")
    return await _set_reaction(user, message_id, saved, True)


@router.delete("/messages/{message_id}/reactions/{emoji}", status_code=status.HTTP_200_OK, responses={**_NO_MESSAGE, **_REFUSED, **_TOO_MANY})
async def take_reaction_back(message_id: Id, emoji: Emoji, user: User) -> dict[str, Any]:
    """Take your reaction back, also one that is left out by now. Returns the message's `reactions`."""
    return await _set_reaction(user, message_id, emoji_list.QUICK.get(emoji, emoji), False)


@router.post("/messages/{message_id}/report", status_code=status.HTTP_204_NO_CONTENT, responses={**_NO_MESSAGE, **_REFUSED, **_TOO_MANY})
async def report_message(message_id: Id, user: User) -> None:
    """Report someone else's message to the moderators. Reporting it again changes nothing. The third person's report hides it."""
    if not report_limiter.allow(user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many reports at once. Try again in a minute.")
    try:
        await run_in_threadpool(community.report, user, message_id)
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/messages/{message_id}/author", status_code=status.HTTP_200_OK, responses={**_NO_MESSAGE, **_REFUSED, **_TOO_MANY})
async def message_author(message_id: Id, user: User, mention: Annotated[int | None, Query(ge=1, le=community.MOST_MENTIONS)] = None) -> dict[str, Any]:
    """The fan card of a message's author, or of the `mention`-th person it mentions (see GET /fans/{public_id})."""
    try:
        author = await run_in_threadpool(community.author_id, user, message_id, mention)
    except Exception as exc:
        raise _error(exc) from exc
    return await open_card(user, author_id=author)
