"""Match rooms: an admin makes one for a match, and this ends it (supabase_community_match_rooms.sql).

The database invites both clubs' fans and says it in General, together with making the room. A room is read-only from the end of its
match, when `ended_at` is set, and is gone 24 hours later. "The end" is:

    finished               the football data says so, also after extra time and penalties
    postponed, cancelled   the same. If the match gets a new time within those 24 hours, the room opens again
    time                   3.5 hours after the kick-off, if the football data doesn't answer or doesn't know the match

Once a minute `check` compares the rooms with the football data. Nothing it does depends on the last time it ran, so after the server
has slept it catches up at once, and every change is made only if nobody has made it yet. For the requests to football-data.org see `_look_up`.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from postgrest.exceptions import APIError
from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import community, community_live, jobs, moderation, profiles, roles
from app.services.football import FootballService
from app.services.paging import all_rows

logger = logging.getLogger(__name__)

LENGTH = timedelta(hours=community.MATCH_HOURS)
LONGEST = timedelta(hours=6)  # after the kick-off it ends then at the latest, whatever the football data says
FURTHEST = timedelta(days=180)
START_DELAY_SECONDS = 15
EVERY_SECONDS = 60
NEAR = timedelta(minutes=15)  # from this long before the kick-off it looks every minute,
LIST_SECONDS = 1800  # before that every half hour,
ONE_SECONDS = 6 * 3600  # and at a match that isn't in the list, because it is some days away, every 6 hours,
ONE_NEAR_SECONDS = 600  # or every 10 minutes if it should be on now;
ONES_AT_ONCE = 2  # so many of those in a minute
GOING_ON = ("scheduled", "live", "halftime", "suspended")
RECORD_SECONDS = 600


class BadKickoff(ValueError):
    """The message is safe to show."""


# -- making and deleting one, for admins --------------------------------------------------------------------
async def clubs(svc: FootballService) -> dict[int, dict[str, Any]]:
    """Those in our team list, and those that are only in the Champions League, by id. Without the latter if they don't load."""
    ours = {c["id"]: c for c in await svc.onboarding_catalog() if c["league"] != "International"}
    try:
        return {**{c["id"]: c for c in await svc.champions_league_clubs()}, **ours}
    except Exception as exc:
        logger.warning("Match rooms: no Champions League clubs (%s)", type(exc).__name__)
        return ours


async def next_match(svc: FootballService, one: int, other: int) -> dict[str, Any] | None:
    """The next match between two clubs, also one that is on now. None if the football data has none. Raises if it doesn't answer."""
    since = datetime.now(timezone.utc) - LENGTH
    for match in (await svc.team_matches(one, None, 1000))["matches"]:  # the first is the earliest
        teams = {(match[side] or {}).get("id") for side in ("home_team", "away_team")}
        if teams == {one, other} and match["status"] in GOING_ON and match["utc_date"] and _time(match["utc_date"]) > since:
            return match
    return None


def as_shown(match: dict[str, Any]) -> dict[str, Any]:
    """For /admin. `time_known`: false while only the day is fixed."""
    return {
        "match_id": match["id"], "kickoff": match["utc_date"], "time_known": match["status_raw"] != "SCHEDULED",
        "competition": (match["competition"] or {}).get("name"), "home_id": match["home_team"]["id"], "away_id": match["away_team"]["id"],
    }  # fmt: skip


def checked_kickoff(kickoff: datetime) -> datetime:
    """A time that an admin has set. Raises BadKickoff."""
    now = datetime.now(timezone.utc)
    if kickoff.tzinfo is None:
        raise BadKickoff("The kick-off needs a time zone.")
    if kickoff < now - LENGTH:
        raise BadKickoff("This match is over by now. Choose a later kick-off.")
    if kickoff > now + FURTHEST:
        raise BadKickoff("This kick-off is more than half a year away. Choose an earlier one.")
    return kickoff.astimezone(timezone.utc)


def _club(club: dict[str, Any]) -> dict[str, Any]:
    return {**{k: club[k] for k in ("id", "name", "logo_url", "club_colors")}, "short_name": club["short_name"] or club["name"]}


def _refuse_others(admin_id: str) -> None:
    # Asked again: the signed-in identity may be up to a minute old.
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()


def create(admin_id: str, home: dict[str, Any], away: dict[str, Any], kickoff: datetime, match: dict[str, Any] | None) -> int:
    """Make the room, invite both clubs' fans and say it in General. `match`: what the football data says, None if an admin set the
    time. Returns the room's id. Raises Refused if the match has a room."""
    _refuse_others(admin_id)
    about = {"home": _club(home), "away": _club(away), "competition": (match["competition"] or {}).get("name") if match else None}
    name = f"{about['home']['short_name']} vs {about['away']['short_name']}"
    new = {
        "room_name": name, "key": f"fd:{match['id']}" if match else f"own:{min(home['id'], away['id'])}-{max(home['id'], away['id'])}:{kickoff.date()}",
        "match_id": match["id"] if match else None, "home": home["id"], "away": away["id"], "starts": kickoff.isoformat(),
        "details": about, "message": f"There is a chat room for {name}",
    }  # fmt: skip
    made: list[dict[str, Any]] = []

    def act() -> bool:
        made.extend(supabase.rpc("chat_match_create", new).execute().data)
        return True

    try:
        moderation.logged(admin_id, "match_room_created", {"room_name": name}, act)
    except APIError as exc:
        if "room exists" in (exc.message or ""):
            raise community.Refused("This match has a room already.") from exc
        raise
    try:
        community.posted_by_app(made[0]["message_id"])
    except Exception as exc:  # the room is there: open pages find the message within a minute
        logger.warning("Match rooms: a new room wasn't told live (%s: %s)", type(exc).__name__, exc)
    return made[0]["room_id"]


def delete(admin_id: str, room_id: int) -> None:
    """For a mistake: the room, its messages and invitations, and the app's message in General. Raises NoSuchRoom."""
    _refuse_others(admin_id)
    rows = supabase.table("chat_rooms").select("name").eq("id", room_id).eq("kind", "match").limit(1).execute().data
    if not rows:
        raise community.NoSuchRoom()
    said: list[dict[str, Any]] = []

    def act() -> bool:
        said.extend(supabase.rpc("chat_match_delete", {"room": room_id}).execute().data)
        return True

    community_live.moving(lambda: moderation.logged(admin_id, "match_room_deleted", {"room_name": rows[0]["name"]}, act))
    for message in said:
        community_live.remove(message["room_id"], message["message_id"])


# -- the end, and new kick-off times ---------------------------------------------------------------------------
def _time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def decide(room: dict[str, Any], match: dict[str, Any] | None, stale: bool, now: datetime) -> dict[str, Any]:
    """What has to change in a room's row. `match`: what the football data says, None if nothing; `stale`: from an old copy, which only
    counts if it says that the match is finished."""
    ended, kickoff = room["ended_at"] is not None, _time(room["kickoff"])

    def end(reason: str) -> dict[str, Any]:
        # After a sleep: when it was over, not when that was noticed.
        return {} if ended else {"ended_at": min(now, kickoff + LENGTH).isoformat(), "end_reason": reason}

    if match and match["status"] == "finished":
        return end("finished")
    if match and not stale:
        if match["status"] in ("postponed", "cancelled"):
            return end(match["status"])
        starts = _time(match["utc_date"]) if match["utc_date"] else kickoff
        moved = {"kickoff": starts.isoformat()} if starts != kickoff else {}
        if ended:
            return {**moved, "ended_at": None, "end_reason": None} if now < starts + LENGTH else {}
        if now < starts + LONGEST:
            return moved
        return {**moved, **end("time")}
    return end("time") if now >= kickoff + LENGTH else {}


_listed_at = float("-inf")  # when the list was asked last, in this process
_asked: dict[int, float] = {}  # the same for a match by itself


async def _look_up(svc: FootballService, rooms: list[dict[str, Any]], now: datetime) -> dict[int, tuple[dict[str, Any], bool]]:
    """What the football data says about these rooms' matches by id, each with whether it is stale. Those it wasn't asked about, or that
    it doesn't know, are missing.

    Requests to football-data.org: near a match one a minute at most, for the list of the matches from yesterday to tomorrow. The
    notifier asks for the same list, so most are answered from the cache: it keeps the list for a minute during a match, else for 5. And at
    most ONES_AT_ONCE for matches by themselves."""
    global _listed_at
    near = {r["external_match_id"] for r in rooms if not r["ended_at"] and _time(r["kickoff"]) - NEAR <= now}
    found: dict[int, tuple[dict[str, Any], bool]] = {}
    clock = time.monotonic()
    listed = bool(rooms) and (bool(near) or clock - _listed_at >= LIST_SECONDS)
    if listed:
        _listed_at = clock
        try:
            answer = await svc.matches(now.date() - timedelta(days=1), now.date() + timedelta(days=1), None, None)
            found = {m["id"]: (m, answer["meta"]["stale"]) for m in answer["matches"]}
        except Exception as exc:
            logger.info("Match rooms: the football data doesn't answer (%s)", type(exc).__name__)
    ids = [r["external_match_id"] for r in rooms if r["external_match_id"] not in found]
    due = [i for i in ids if clock - _asked.get(i, float("-inf")) >= (ONE_NEAR_SECONDS if i in near else ONE_SECONDS)]
    for match_id in sorted(due, key=lambda i: (i not in near, _asked.get(i, float("-inf"))))[:ONES_AT_ONCE]:
        _asked[match_id] = clock
        try:
            found[match_id] = await svc.match_now(match_id)
        except Exception as exc:
            logger.info("Match rooms: the football data doesn't answer about one match (%s)", type(exc).__name__)
    return found


def _rooms(now: datetime) -> list[dict[str, Any]]:
    """The match rooms that can still change: not those of a finished match, nor those that are over. One that nobody has ended yet can,
    however late it is: the match may have been moved while the server slept. The clean-up starts later than this does."""
    columns = "id, kind, name, external_match_id, kickoff, ended_at, end_reason"
    rows = all_rows(lambda: supabase.table("chat_rooms").select(columns).eq("kind", "match").order("id"))
    return [r for r in rows if r["end_reason"] != "finished" and (r["ended_at"] is None or not community._gone(r))]


def _apply(room: dict[str, Any], changes: dict[str, Any]) -> bool:
    """Only if it hasn't ended, or opened again, since it was read. Open pages hear about it at once."""
    query = supabase.table("chat_rooms").update(changes).eq("id", room["id"])
    query = query.eq("ended_at", room["ended_at"]) if room["ended_at"] else query.is_("ended_at", "null")
    if not query.execute().data:
        return False
    logger.info("Match rooms: %s: %s", room["name"], ", ".join(f"{k} {v}" for k, v in changes.items()))
    community_live.changed(room["id"])
    return True


async def check(svc: FootballService) -> str:
    """Compare every match room with the football data once. Returns what to show on /admin."""
    now = datetime.now(timezone.utc)
    rooms = await run_in_threadpool(_rooms, now)
    for old in _asked.keys() - {r["external_match_id"] for r in rooms}:
        del _asked[old]
    said = await _look_up(svc, [r for r in rooms if r["external_match_id"]], now)
    open_rooms = 0
    for room in rooms:
        match, stale = said.get(room["external_match_id"], (None, True))
        changes = decide(room, match, stale, now)
        if changes:
            await run_in_threadpool(_apply, room, changes)
        open_rooms += not {**room, **changes}["ended_at"]
    return f"{open_rooms} match {'room is' if open_rooms == 1 else 'rooms are'} open" if open_rooms else "No match room is open"


async def matches_loop(svc: FootballService) -> None:
    await asyncio.sleep(START_DELAY_SECONDS)
    last, recorded_at = None, float("-inf")
    while True:
        try:
            told = ("ok", await check(svc))
        except Exception as exc:
            logger.warning("Match rooms crashed: %r", exc)
            told = ("failed", f"Run crashed ({type(exc).__name__}), trying again in a minute")
        if told != last or time.monotonic() - recorded_at >= RECORD_SECONDS:  # not every minute: each is a write
            await run_in_threadpool(jobs.record, jobs.MATCH_ROOMS, *told)
            last, recorded_at = told, time.monotonic()
        await asyncio.sleep(EVERY_SECONDS)
