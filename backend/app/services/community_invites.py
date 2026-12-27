"""Invitations to the room of someone's favourite club, and two toasts: "people are talking" and "say hello".

One invitation per person and club, ever: its row in `chat_invites` stays, so it isn't sent again when Community is closed and
opened, or when they pick the club again. The notification and the question in the app are the same invitation: answering one
closes the other. Nobody joins a room without pressing Join.

It is sent when someone who can see Community picks a favourite club (their page asks at once, see on_open), and to everyone
in the background when an admin opens Community to everyone. That job works through the accounts in small steps. Until it is
done there is a note in notifier_state, so after a restart it goes on: who has an invitation already is skipped.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Any, Literal

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import comments, community, community_online, jobs, moderation, roles
from app.services.community import room_name
from app.services.football import FootballService
from app.services.paging import all_rows

logger = logging.getLogger(__name__)

KIND = "community_invite"  # the notification
MATCH_INVITE = "community_match_invite"  # a notification too: sent by the database (chat_match_create, chat_match_question)
HELLO = "community_hello"  # the toast: its switch in the notification settings, and its row (see _first_today)
TALKING = "community_talking"  # the other toast's switch in the notification settings; the database looks at it (chat_talking)
MENTION = "community_mention"  # a notification, sent by the database with the message (chat_post_mentioning)
HELLO_FROM = 3  # other people online
MOST_ROOMS = 3  # the database decides (supabase_community.sql)
Answer = Literal["join", "not_now"]
Clubs = dict[int, dict[str, Any]]  # the clubs in our team list, by id

TO_DO = "community_invites"  # in notifier_state, while people still have to be invited: {"sent": how many so far}
STEP = 100  # accounts at a time
PAUSE_SECONDS = 2
START_DELAY_SECONDS = 60
RETRY_SECONDS = 600
_one_at_a_time = Lock()


class NoInvitation(Exception):
    """This person was never invited to this club's room."""


async def club_list(svc: FootballService) -> Clubs:
    return {c["id"]: c for c in await svc.onboarding_catalog() if c["league"] != "International"}


# -- one person ----------------------------------------------------------------------------
def _send(people: dict[str, dict[str, Any]], seen: bool = False) -> None:
    """Invite each user id to its club. Who has the invitation already keeps it as it is. The notifications go first: if the
    server stops in between, the invitations aren't there yet, and the next try completes them. `seen`: the page is about to
    ask the question itself, so the notification doesn't pop up on top of it."""
    now = datetime.now(timezone.utc).isoformat()
    notices, invites = [], []
    for user_id, club in people.items():
        name = club["short_name"] or club["name"]
        notices.append({
            "user_id": user_id, "kind": KIND, "title": f"Join the {name} community?",
            "body": f"Chat with other {name} fans in a room in the club’s colours.",
            "link": "/community", "image": club["logo_url"], "data": {"club_id": club["id"]},
            "dedupe_key": f"{KIND}:{club['id']}", "read_at": now if seen else None,
        })  # fmt: skip
        invites.append({"user_id": user_id, "club_id": club["id"]})
    supabase.table("notifications").upsert(notices, on_conflict="user_id,dedupe_key", ignore_duplicates=True).execute()
    supabase.table("chat_invites").upsert(invites, on_conflict="user_id,club_id", ignore_duplicates=True).execute()


def _is_favourite(user: dict[str, Any], club_id: int) -> bool:
    """The signed-in identity may be up to a minute old, from before they picked it: then their account is read again."""
    return comments.favourite(user, "club") == club_id or comments.favourite(roles.account(user["id"]) or {}, "club") == club_id


def _invitation(user: dict[str, Any], club_id: int, picked: bool, clubs: Clubs, joined: list[dict[str, Any]]) -> dict[str, Any] | None:
    club = clubs.get(club_id)
    if club is None or any(r["club_id"] == club_id for r in joined):
        return None
    room = supabase.table("chat_rooms").select("state").eq("club_id", club_id).limit(1).execute().data
    if room and room[0]["state"] == "closed":
        return None
    invite = supabase.table("chat_invites").select("answer").eq("user_id", user["id"]).eq("club_id", club_id).limit(1).execute().data
    if invite and invite[0]["answer"]:
        return None
    if not invite:
        # Before Community opens to everyone, only who picks a club now is invited, not everyone who has one.
        if not (picked or community.visible_to() == "everyone") or not _is_favourite(user, club_id):
            return None
        _send({user["id"]: club}, seen=True)
    names = _names(clubs)
    return {"club": club, "leave": [{"id": r["id"], "name": room_name(r, names)} for r in joined] if len(joined) >= MOST_ROOMS else []}


def _names(clubs: Clubs) -> dict[int, str]:
    return {i: c["short_name"] or c["name"] for i, c in clubs.items()}


def talking(user_id: str, clubs: Clubs) -> list[dict[str, Any]]:
    """General and those of their rooms where others have written since they were last told, General first: each is told once, on
    all their devices together. See chat_talking in supabase_community_talking_mentions.sql."""
    names = _names(clubs)
    return [{"room_id": r["id"], "name": room_name(r, names)} for r in supabase.rpc("chat_talking", {"viewer": user_id}).execute().data]


def on_open(user: dict[str, Any], club_id: int | None, picked: bool, clubs: Clubs, tell: bool) -> dict[str, Any]:
    """What a page asks once when it opens. Doesn't count them as online. `tell`: also where people are talking, which goes after the
    invitations and before "say hello"."""
    ids = community._joined(user["id"])
    joined = supabase.table("chat_rooms").select("*").in_("id", list(ids)).order("id").execute().data if ids else []
    invitation = _invitation(user, club_id, picked, clubs, joined) if club_id else None
    match = _match_invitation(user["id"])
    told = talking(user["id"], clubs) if tell else []
    hello = None if invitation or match or told else _hello(user["id"], joined, clubs)
    return {"invitation": invitation, "match_invitation": match, "talking": told, "hello": hello, **community.unread_total(user["id"])}


def _match_invitation(user_id: str) -> dict[str, Any] | None:
    """The room of their favourite club's next match, if they still have to be asked: see chat_match_question in
    supabase_community_match_rooms.sql. As in the notification's `data`, with its title as `name`."""
    asked = supabase.rpc("chat_match_question", {"viewer": user_id}).execute().data
    return next(({**{k: r[k] for k in ("room_id", "name", "kickoff")}, "home": r["about"]["home"], "away": r["about"]["away"]} for r in asked), None)


def answer_match(user_id: str, room_id: int, value: Answer) -> None:
    """Save it, also in the notification. A room is opened, not joined: "join" only fails if it can't be. Raises NoSuchRoom and Refused."""
    if value == "join":
        community._open_room("id", room_id)
    supabase.rpc("chat_match_answer", {"viewer": user_id, "room": room_id, "reply": value}).execute()


def answer(user: dict[str, Any], club_id: int, value: Answer, leave: int | None) -> dict[str, Any] | None:
    """Join the club's room, or not now. `leave`: a room to leave first, for who is in 3. Returns the room they joined."""
    if not supabase.table("chat_invites").select("club_id").eq("user_id", user["id"]).eq("club_id", club_id).limit(1).execute().data:
        raise NoInvitation()
    room = None
    if value == "join":
        try:
            room = community.club_room(user, club_id)  # also finds a closed one before anything is left
        except community.NoSuchRoom:
            community.create_club_room(club_id)
            room = community.club_room(user, club_id)
        if leave is not None:
            community.leave(user["id"], leave)
        room = community.join(user, room["id"])
    _close(user["id"], club_id, value, room["id"] if room else None)
    return room


def _close(user_id: str, club_id: int, value: Answer, room_id: int | None) -> None:
    """Save the answer, and in the notification, which open pages look at. "Not now" doesn't undo a Join from another page."""
    invite = supabase.table("chat_invites").update({"answer": value}).eq("user_id", user_id).eq("club_id", club_id)
    if value == "not_now":
        invite = invite.is_("answer", "null")
    if not invite.execute().data:
        return
    changes = {
        "read_at": datetime.now(timezone.utc).isoformat(),
        "data": {"club_id": club_id, "answer": value},
        "link": f"/community/{room_id}" if room_id else "/community",
    }
    supabase.table("notifications").update(changes).eq("user_id", user_id).eq("dedupe_key", f"{KIND}:{club_id}").execute()


def joined(user: dict[str, Any], room: dict[str, Any]) -> None:
    """They joined a room on the Community page: that answers its invitation too, also one that wasn't sent yet, so that they
    aren't invited after they leave. Runs after the answer."""
    club_id = room["club_id"]
    if club_id is None:
        return
    try:
        if comments.favourite(user, "club") == club_id:
            row = {"user_id": user["id"], "club_id": club_id}
            supabase.table("chat_invites").upsert(row, on_conflict="user_id,club_id", ignore_duplicates=True).execute()
        _close(user["id"], club_id, "join", room["id"])
    except Exception as exc:
        logger.warning("Community: an invitation stays open after joining (%s: %s)", type(exc).__name__, exc)


# -- "say hello" ------------------------------------------------------------------------------
def _hello(user_id: str, joined: list[dict[str, Any]], clubs: Clubs) -> dict[str, Any] | None:
    """The busiest of their rooms, if enough other people are online there, once a day. Only a number, never who."""
    others = community_online.others(user_id)
    rooms = [r for r in joined if r["state"] == "open" and others[r["id"]] >= HELLO_FROM]
    if not rooms:
        return None
    prefs = supabase.table("notification_prefs").select("prefs").eq("user_id", user_id).limit(1).execute().data
    if prefs and (prefs[0]["prefs"] or {}).get(HELLO) is False:
        return None
    if moderation.is_muted(user_id) or not _first_today(user_id):
        return None
    room = max(rooms, key=lambda r: others[r["id"]])
    return {"room_id": room["id"], "name": room_name(room, _names(clubs)), "others": others[room["id"]]}


def _first_today(user_id: str) -> bool:
    """True once in 24 hours, for all their devices together. Remembered as a notification that is deleted already: nobody sees
    it, only one of two pages at the same moment can add it, and the notifier's clean-up removes it."""
    now = datetime.now(timezone.utc)
    lately = supabase.table("notifications").select("id").eq("user_id", user_id).eq("kind", HELLO).gte("created_at", (now - timedelta(days=1)).isoformat())
    if lately.limit(1).execute().data:
        return False
    row = {
        "user_id": user_id, "kind": HELLO, "title": "Say hello", "data": {}, "dedupe_key": f"{HELLO}:{now.date()}",
        "read_at": now.isoformat(), "dismissed_at": now.isoformat(),
    }  # fmt: skip
    return bool(supabase.table("notifications").upsert(row, on_conflict="user_id,dedupe_key", ignore_duplicates=True).execute().data)


# -- everyone, when Community opens ------------------------------------------------------------
def opening() -> None:
    """Note that everyone has to be invited. Call it before Community opens to everyone, so that a restart can't lose it."""
    _note(0)


def _note(sent: int) -> None:
    row = {"key": TO_DO, "value": {"sent": sent}, "updated_at": datetime.now(timezone.utc).isoformat()}
    supabase.table("notifier_state").upsert(row, on_conflict="key").execute()


def withdraw() -> None:
    """Fewer people can see Community now: take the notifications away. The invitations stay, so nobody gets a second one;
    who hasn't answered is asked again by their page once they can see Community. Never raises."""
    now = datetime.now(timezone.utc).isoformat()
    try:
        supabase.table("notifications").update({"dismissed_at": now, "read_at": now}).in_("kind", [KIND, MATCH_INVITE]).is_("dismissed_at", "null").execute()
    except Exception as exc:
        logger.warning("Community: invitations not taken away (%s: %s)", type(exc).__name__, exc)


def _to_do() -> int | None:
    """How many are sent so far, or None if there is nothing to do."""
    note = supabase.table("notifier_state").select("value").eq("key", TO_DO).limit(1).execute().data
    return note[0]["value"]["sent"] if note and community.visible_to() == "everyone" else None


def _invite(users: list[dict[str, Any]], clubs: Clubs) -> int:
    """Invite those of these accounts who have a favourite club, no invitation to it yet, and aren't in its room. Returns how many."""
    chosen = {u["id"]: clubs[club] for u in users if (club := comments.favourite(u, "club")) in clubs}
    if not chosen:
        return 0
    people, club_ids = list(chosen), list({c["id"] for c in chosen.values()})
    rooms = {r["id"]: r for r in supabase.table("chat_rooms").select("id, club_id, state").in_("club_id", club_ids).execute().data}
    closed = {r["club_id"] for r in rooms.values() if r["state"] == "closed"}
    members = all_rows(lambda: supabase.table("chat_members").select("user_id, room_id").in_("user_id", people).order("user_id").order("room_id"))
    invites = all_rows(lambda: supabase.table("chat_invites").select("user_id, club_id").in_("user_id", people).order("user_id").order("club_id"))
    skip = {(m["user_id"], rooms[m["room_id"]]["club_id"]) for m in members if m["room_id"] in rooms} | {(i["user_id"], i["club_id"]) for i in invites}
    left = {i: club for i, club in chosen.items() if club["id"] not in closed and (i, club["id"]) not in skip}
    if left:
        _send(left)
    return len(left)


def _invite_everyone(clubs: Clubs) -> None:
    if not _one_at_a_time.acquire(blocking=False):
        return
    try:
        page = 1
        # Asked before every step: an admin may close Community again meanwhile.
        while (sent := _to_do()) is not None:
            users = [u.model_dump() for u in supabase.auth.admin.list_users(page=page, per_page=STEP)]
            sent += _invite(users, clubs)
            if len(users) < STEP:
                supabase.table("notifier_state").delete().eq("key", TO_DO).execute()
                jobs.record(jobs.INVITES, "ok", f"Community opened to everyone: {sent:,} {'person' if sent == 1 else 'people'} invited")
                return
            _note(sent)
            page += 1
            time.sleep(PAUSE_SECONDS)
        withdraw()  # those of the last step
        jobs.record(jobs.INVITES, "ok", "Stopped: Community isn’t open to everyone any more")
    finally:
        _one_at_a_time.release()


async def run(svc: FootballService) -> None:
    """Invite everyone who still has to be, if anyone, and record it for /admin. Never raises: it is tried again in 10 minutes."""
    try:
        if await run_in_threadpool(_to_do) is not None:
            clubs = await club_list(svc)
            if not clubs:
                raise RuntimeError("no club list")
            await run_in_threadpool(_invite_everyone, clubs)
    except Exception as exc:
        logger.warning("Community invitations crashed: %r", exc)
        await run_in_threadpool(jobs.record, jobs.INVITES, "failed", f"Stopped halfway ({type(exc).__name__}), trying again in 10 minutes")


async def invites_loop(svc: FootballService) -> None:
    await asyncio.sleep(START_DELAY_SECONDS)
    while True:
        await run(svc)
        await asyncio.sleep(RETRY_SECONDS)


def numbers() -> dict[str, int]:
    """For /admin: how many were invited, and what they answered."""

    def count(value: Answer | None) -> int:
        query = supabase.table("chat_invites").select("club_id", count="exact")
        return (query.eq("answer", value) if value else query).limit(1).execute().count or 0

    return {"sent": count(None), "joined": count("join"), "not_now": count("not_now")}
