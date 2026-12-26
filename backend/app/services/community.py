"""Community: chat rooms (supabase_community.sql). Only this backend reads and writes them.

    General    everyone is in it
    club       one per club; at most 3 per person, by joining. Others can read the latest messages, but not live
    match      for everyone, during a match

Who can see Community at all is one setting: admins, moderators too, or everyone. The routes ask `can_see` before
anything else, so that others get the same answer whether a room exists or not.

A message is saved without its author's name and photo: they are looked up each time, so a hidden profile is neutral
on old messages too. No answer and no live message has a user id or an email. Live messages: community_live.py.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import logging
import time
from typing import Any, Literal

from postgrest.exceptions import APIError

from app.database import supabase
from app.services import comments, community_live, community_online, moderation, profiles, roles
from app.services.fans import _photo
from app.services.football import normalize_name
from app.services.paging import all_rows
from app.services.table_guard import MISSING_TABLE_CODES
from app.services.word_filter import is_blocked

logger = logging.getLogger(__name__)

MAX_BODY = 300
PAGE = 50
MAX_FOUND = 20
VisibleTo = Literal["admins", "moderators", "everyone"]
_SEEN_BY: dict[str, tuple[str, ...]] = {"admins": ("admin",), "moderators": ("admin", "moderator"), "everyone": ("admin", "moderator", "user")}


class MessageError(ValueError):
    """Invalid message; the text is safe to show."""


class NoSuchRoom(Exception):
    """The room doesn't exist (any more)."""


class Refused(Exception):
    """Not possible in this room, or not for this person; the message is safe to show."""


# -- who can see it --------------------------------------------------------------------------
def visible_to() -> VisibleTo:
    return supabase.table("chat_settings").select("visible_to").limit(1).execute().data[0]["visible_to"]


def can_see(user: dict[str, Any]) -> bool:
    return profiles.is_admin(user) or profiles.role(user) in _SEEN_BY[visible_to()]


def set_visible_to(admin_id: str, value: VisibleTo) -> None:
    """Change who can see Community, and log it. The database moves every room to a new channel."""
    # Asked again: the signed-in identity may be up to a minute old.
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    if visible_to() == value:
        return

    def change() -> Any:
        return supabase.table("chat_settings").update({"visible_to": value}).eq("id", True).execute().data

    community_live.moving(lambda: moderation.logged(admin_id, f"community_{value}", {}, change))


def moderator_removed() -> None:
    """Someone lost the moderator role, and with it the right to listen to every club room. Runs after the answer."""
    for wait in (0, 2, 10):
        time.sleep(wait)
        try:
            community_live.moving(lambda: supabase.rpc("chat_move_channels", {}).execute())
            return
        except Exception as exc:
            logger.warning("Community: channels not moved (%s: %s)", type(exc).__name__, exc)
    logger.error("Community: a removed moderator may hear club rooms for up to an hour. Remove the role again to try again.")


# -- rooms ---------------------------------------------------------------------------------
def _joined(user_id: str) -> set[int]:
    return {r["room_id"] for r in supabase.table("chat_members").select("room_id").eq("user_id", user_id).execute().data}


def _room(row: dict[str, Any], user: dict[str, Any], joined: bool) -> dict[str, Any]:
    """A room as this user sees it. `channel`: the private Realtime channel, null if they may not listen
    (the database decides in the end: private.chat_can_listen)."""
    may_listen = row["state"] != "closed" and (row["kind"] != "club" or joined or profiles.can_moderate(user))
    return {
        **{k: row[k] for k in ("id", "kind", "state", "club_id", "name", "home_team_id", "away_team_id", "kickoff", "ended_at")},
        "match_id": row["external_match_id"],
        "joined": joined,
        "channel": community_live.topic(row["channel"]) if may_listen and row["channel"] else None,
    }


def _no_room_yet(club_id: int) -> dict[str, Any]:
    empty = dict.fromkeys(("id", "channel", "name", "external_match_id", "home_team_id", "away_team_id", "kickoff", "ended_at", "last_message_id"))
    return {**empty, "kind": "club", "state": "open", "club_id": club_id, "members": 0}


def _every_room(user: dict[str, Any]) -> tuple[list[dict[str, Any]], set[int]]:
    """All rows, and the ids of the club rooms this user is in. Counts them as online."""
    rows = all_rows(lambda: supabase.rpc("chat_room_list", {}).order("id"))
    joined = _joined(user["id"])
    community_online.seen(user["id"], joined)
    return rows, joined


def _shown(rows: list[dict[str, Any]], user: dict[str, Any], joined: set[int]) -> list[dict[str, Any]]:
    """With the numbers of people. A closed room only for who is in it, to leave it."""
    online = community_online.counter()
    return [
        {
            **_room(r, user, r["id"] in joined),
            "members": r["members"] if r["kind"] == "club" else None,
            "online": online(r),
            "last_message_id": r["last_message_id"],
        }
        for r in rows
        if r["state"] != "closed" or r["id"] in joined
    ]


def rooms(user: dict[str, Any]) -> list[dict[str, Any]]:
    """General, match rooms, and the club rooms that they are in, that have members, or that are their favourite club's."""
    rows, joined = _every_room(user)
    favourite = comments.favourite(user, "club")
    if favourite and not any(r["club_id"] == favourite for r in rows):
        rows.append(_no_room_yet(favourite))
    shown = [r for r in rows if r["kind"] != "club" or r["members"] or (favourite and r["club_id"] == favourite)]
    return _shown(shown, user, joined)


def search(user: dict[str, Any], text: str, clubs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Club rooms by name: the `clubs` of our team list, with or without a room, and the clubs people asked for."""
    wanted = normalize_name(text)
    rows, joined = _every_room(user)
    if not wanted:
        return []
    by_club = {r["club_id"]: r for r in rows if r["club_id"]}
    named = [(by_club.get(c["id"]) or _no_room_yet(c["id"]), (c["name"], c["short_name"], c["tla"])) for c in clubs]
    named += [(r, (r["name"],)) for r in rows if r["kind"] == "club" and r["name"]]
    found = [row for row, names in named if any(wanted in normalize_name(n) for n in names)]
    return _shown(found, user, joined)[:MAX_FOUND]


def _open_room(column: str, value: int) -> dict[str, Any]:
    """The room's row. Raises NoSuchRoom, or Refused if it is closed."""
    rows = supabase.table("chat_rooms").select("*").eq(column, value).limit(1).execute().data
    if not rows:
        raise NoSuchRoom()
    if rows[0]["state"] == "closed":
        raise Refused("This room is closed.")
    return rows[0]


def club_room(user: dict[str, Any], club_id: int) -> dict[str, Any]:
    """The room of a club in our team list. Raises NoSuchRoom if it has none yet."""
    row = _open_room("club_id", club_id)
    return _room(row, user, row["id"] in _joined(user["id"]))


def create_club_room(club_id: int) -> None:
    supabase.table("chat_rooms").upsert({"kind": "club", "club_id": club_id}, on_conflict="club_id", ignore_duplicates=True).execute()


def join(user: dict[str, Any], room_id: int) -> dict[str, Any]:
    row = _open_room("id", room_id)
    if row["kind"] != "club":
        raise Refused("Everyone is in this room already.")
    try:
        member = {"room_id": room_id, "user_id": user["id"]}
        supabase.table("chat_members").upsert(member, on_conflict="room_id,user_id", ignore_duplicates=True).execute()
    except APIError as exc:
        if "too many rooms" in (exc.message or ""):
            raise Refused("You can be in 3 club rooms. Leave one to join this one.") from exc
        if "not joinable" in (exc.message or ""):  # closed since it was read
            raise Refused("This room is closed.") from exc
        raise
    return _room(row, user, True)


def leave(user_id: str, room_id: int) -> None:
    """Also a closed room: it counts as one of the three."""
    community_live.moving(lambda: supabase.table("chat_members").delete().eq("room_id", room_id).eq("user_id", user_id).execute())


# -- messages --------------------------------------------------------------------------------
def clean_body(text: str) -> str:
    """The message as it is saved. The word filter is the one for comments. Raises MessageError."""
    text = comments.tidy(text)
    if not text:
        raise MessageError("Write a message first.")
    if len(text) > MAX_BODY:
        raise MessageError(f"Messages can be at most {MAX_BODY} characters.")
    if is_blocked(text):
        raise MessageError("Your message has a word that isn’t allowed here. Please change it and try again.")
    return text


def _author(user: dict[str, Any], hidden: bool) -> dict[str, Any]:
    """As others see them, by the same rules as on comments: a neutral name and no photo while a moderator hides their profile."""
    return {
        "author_name": profiles.shown_name(user["id"], None) if hidden else comments.display_name(user),
        "author_avatar": None if hidden else _photo(user),
        "author_club_id": comments.favourite(user, "club"),
    }


def _message(row: dict[str, Any], author: dict[str, Any]) -> dict[str, Any]:
    return {**{k: row[k] for k in ("id", "body", "created_at")}, **author}


def messages(user: dict[str, Any], room_id: int, before: int | None) -> dict[str, Any]:
    """The room, and its latest messages or those before a message, newest first."""
    row = _open_room("id", room_id)
    joined = row["kind"] == "club" and room_id in _joined(user["id"])
    page = supabase.rpc("chat_page", {"viewer": user["id"], "room": room_id, "before": before, "page": PAGE}).execute().data
    authors = {i: _author({"id": i, **a}, a["hidden"]) for i, a in page["authors"].items()}
    shown = [{**_message(m, authors[m["user_id"]]), "is_mine": m["user_id"] == user["id"]} for m in page["messages"]]
    return {"room": _room(row, user, joined), "messages": shown, "more": len(shown) == PAGE, "muted_until": moderation.muted_until(user["id"])}


def post(user: dict[str, Any], room_id: int, body: str) -> dict[str, Any]:
    row = _open_room("id", room_id)
    if row["state"] == "read_only":
        raise Refused("This room is read-only right now.")
    if row["kind"] == "club" and room_id not in _joined(user["id"]):
        raise Refused("Join this room to write in it.")
    author = _author(user, profiles.is_hidden(user["id"]))  # before saving: an error after it would look as if nothing was posted
    saved = supabase.table("chat_messages").insert({"room_id": room_id, "user_id": user["id"], "body": body}).execute().data[0]
    message = _message(saved, author)
    community_live.add(room_id, message)
    return {**message, "is_mine": True}


def delete(user_id: str, message_id: int) -> bool:
    """Delete the user's own message. False if it isn't theirs or is gone."""
    rows = supabase.table("chat_messages").delete().eq("id", message_id).eq("user_id", user_id).execute().data
    for r in rows:
        community_live.remove(r["room_id"], r["id"])
    return bool(rows)


def delete_person(user_id: str) -> None:
    """Their messages and memberships, before their account is deleted: open pages hear about both."""
    try:
        for r in supabase.table("chat_messages").delete().eq("user_id", user_id).execute().data:
            community_live.remove(r["room_id"], r["id"])
        community_live.moving(lambda: supabase.table("chat_members").delete().eq("user_id", user_id).execute())
    except APIError as exc:
        if exc.code not in MISSING_TABLE_CODES:  # a project without supabase_community.sql
            raise
