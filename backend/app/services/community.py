"""Community: chat rooms (supabase_community.sql). Only this backend reads and writes them.

    General    everyone is in it
    club       one per club; at most 3 per person, by joining. Others can read the latest messages, but not live
    match      for everyone, during a match

Who can see Community at all is one setting: admins, moderators too, or everyone. The routes ask `can_see` before
anything else, so that others get the same answer whether a room exists or not.

A message is saved without its author's name and photo: they are looked up each time, so a hidden profile is neutral
on old messages too. No answer and no live message has a user id or an email, or says who reacted to or reported a
message. Live messages: community_live.py.

The database hides a message (`hidden_at`) at its third report. Then only its author, who isn't told, and moderators see it.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import hmac
import logging
import time
from typing import Any, Literal, get_args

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
KEPT_DAYS = 30  # the same as in chat_page and chat_clean_up
MAX_FOUND = 20
TYPING_UP_TO = 20  # people online in a room: with more, "is typing" would take too much of Supabase's Realtime limits (community_live.py)
TYPIST_SECONDS = 30  # how long someone who may write in a room isn't checked again for "is typing"
VisibleTo = Literal["admins", "moderators", "everyone"]
Switch = Literal["talking", "typing"]
SWITCHES: tuple[Switch, ...] = get_args(Switch)
SEEN_BY: dict[str, tuple[str, ...]] = {"admins": ("admin",), "moderators": ("admin", "moderator"), "everyone": ("admin", "moderator", "user")}


class MessageError(ValueError):
    """Invalid message; the text is safe to show."""


class NoSuchRoom(Exception):
    """The room doesn't exist (any more)."""


class NoSuchMessage(Exception):
    """The message doesn't exist (any more), or this person can't see it."""


class Refused(Exception):
    """Not possible in this room, or not for this person; the message is safe to show."""


# -- who can see it --------------------------------------------------------------------------
def visible_to() -> VisibleTo:
    return supabase.table("chat_settings").select("visible_to").limit(1).execute().data[0]["visible_to"]


def can_see(user: dict[str, Any]) -> bool:
    return profiles.is_admin(user) or profiles.role(user) in SEEN_BY[visible_to()]


def set_visible_to(admin_id: str, value: VisibleTo) -> VisibleTo:
    """Change who can see Community, and log it. The database moves every room to a new channel. Returns who could see it before."""
    # Asked again: the signed-in identity may be up to a minute old.
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    before = visible_to()
    if before == value:
        return before

    def change() -> Any:
        return supabase.table("chat_settings").update({"visible_to": value}).eq("id", True).execute().data

    community_live.moving(lambda: moderation.logged(admin_id, f"community_{value}", {}, change))
    _typists.clear()
    return before


def switches() -> dict[str, bool]:
    """What admins can switch off on /admin, without closing Community."""
    row = supabase.table("chat_settings").select(", ".join(SWITCHES)).limit(1).execute().data[0]
    return {name: row[name] for name in SWITCHES}


def set_switch(admin_id: str, name: Switch, on: bool) -> None:
    """Switch one on or off for everyone, at once, and log it."""
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    if switches()[name] != on:
        change = supabase.table("chat_settings").update({name: on}).eq("id", True)
        moderation.logged(admin_id, f"community_{name}_{'on' if on else 'off'}", {}, lambda: change.execute().data)
        _typists.clear()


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


def person_key(user_id: str, room_id: int) -> str:
    """Stands for a person in answers and live messages of one room. Not their id: only this backend can tell whose key it is,
    and they have another one in each room."""
    return hmac.new(supabase.supabase_key.encode(), f"{room_id}:{user_id}".encode(), "sha256").hexdigest()[:16]


def _room(row: dict[str, Any], user: dict[str, Any], joined: bool) -> dict[str, Any]:
    """A room as this user sees it. `channel`: the private Realtime channel, null if they may not listen
    (the database decides in the end: private.chat_can_listen). `you`: their own key, see person_key()."""
    may_listen = row["state"] != "closed" and (row["kind"] != "club" or joined or profiles.can_moderate(user))
    return {
        **{k: row[k] for k in ("id", "kind", "state", "club_id", "name", "home_team_id", "away_team_id", "kickoff", "ended_at")},
        "match_id": row["external_match_id"],
        "joined": joined,
        "you": person_key(user["id"], row["id"]) if row["id"] else None,
        "channel": community_live.topic(row["channel"]) if may_listen and row["channel"] else None,
    }


def _no_room_yet(club_id: int) -> dict[str, Any]:
    empty = dict.fromkeys(("id", "channel", "name", "external_match_id", "home_team_id", "away_team_id", "kickoff", "ended_at", "last_message_id"))
    return {**empty, "kind": "club", "state": "open", "club_id": club_id, "members": 0}


def every_room(user: dict[str, Any]) -> tuple[list[dict[str, Any]], set[int]]:
    """All rows, and the ids of the club rooms this user is in. Counts them as online."""
    rows = all_rows(lambda: supabase.rpc("chat_room_list", {}).order("id"))
    joined = _joined(user["id"])
    community_online.seen(user["id"], joined)
    return rows, joined


def as_seen(rows: list[dict[str, Any]], user: dict[str, Any], joined: set[int]) -> list[dict[str, Any]]:
    """With the numbers of people. A closed room only for who is in it, to leave it, and for admins, to open it again."""
    online = community_online.counter()
    return [
        {
            **_room(r, user, r["id"] in joined),
            "members": r["members"] if r["kind"] == "club" else None,
            "online": online(r),
            "last_message_id": r["last_message_id"],
        }
        for r in rows
        if r["state"] != "closed" or r["id"] in joined or profiles.is_admin(user)
    ]


def rooms(user: dict[str, Any]) -> list[dict[str, Any]]:
    """General, match rooms, and the club rooms that they are in, that have members, or that are their favourite club's, each
    with their number of unread messages, and whether to send that they are typing there. Closed ones: see as_seen()."""
    rows, joined = every_room(user)
    favourite = comments.favourite(user, "club")
    if favourite and not any(r["club_id"] == favourite for r in rows):
        rows.append(_no_room_yet(favourite))
    shown = [r for r in rows if r["kind"] != "club" or r["members"] or r["state"] == "closed" or (favourite and r["club_id"] == favourite)]
    unread = {r["room_id"]: r["unread"] for r in _unread(user["id"])}
    on = switches()["typing"]
    return [{**r, "unread": unread.get(r["id"], 0), "typing": on and (r["online"] or 0) <= TYPING_UP_TO} for r in as_seen(shown, user, joined)]


def _unread(user_id: str) -> list[dict[str, Any]]:
    """The unread messages per room, at most 10 each: see chat_unread in supabase_community_emoji_unread.sql."""
    return supabase.rpc("chat_unread", {"viewer": user_id}).execute().data


def unread_total(user_id: str) -> dict[str, int | None]:
    """For the button on other pages: General, once they have opened it, and the club rooms they are in. More than 9 is "many".
    `unread_room`: the room they are in, null if that is more than one room or none."""
    rooms = {r["room_id"]: r["unread"] for r in _unread(user_id) if r["kind"] in ("general", "club") and r["unread"]}
    return {"unread": sum(rooms.values()), "unread_room": next(iter(rooms)) if len(rooms) == 1 else None}


def mark_read(user_id: str, room_id: int, message_id: int) -> None:
    """They have seen this room up to this message, on all their devices. The database ignores rooms they aren't in."""
    supabase.rpc("chat_mark_read", {"viewer": user_id, "room": room_id, "upto": message_id}).execute()


def named_rooms(rows: list[dict[str, Any]], clubs: list[dict[str, Any]]) -> list[tuple[dict[str, Any], tuple[str | None, ...]]]:
    """Every club room with the names it can be found by: the `clubs` of our team list, with or without a room, and the clubs
    people asked for."""
    by_club = {r["club_id"]: r for r in rows if r["club_id"]}
    named: list[Any] = [(by_club.get(c["id"]) or _no_room_yet(c["id"]), (c["name"], c["short_name"], c["tla"])) for c in clubs]
    return named + [(r, (r["name"],)) for r in rows if r["kind"] == "club" and r["name"]]


def search(user: dict[str, Any], text: str, clubs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Club rooms by name (see named_rooms)."""
    wanted = normalize_name(text)
    rows, joined = every_room(user)
    if not wanted:
        return []
    found = [row for row, names in named_rooms(rows, clubs) if any(wanted in normalize_name(n) for n in names)]
    return as_seen(found, user, joined)[:MAX_FOUND]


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
    """What everyone may see of it. A new one has no `reactions` yet."""
    return {**{k: row[k] for k in ("id", "body", "created_at")}, "reactions": row.get("reactions", {}), **author}


def _own_view(row: dict[str, Any], user: dict[str, Any], mutes: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    """What only this user gets of a message. `hidden_reports`: the number of reports on a hidden message, for moderators,
    but not on their own: an author isn't told that a message is hidden. `author_mute`: see moderation.author_mutes(), only
    for moderators; null for everyone else."""
    told = row["hidden_at"] and profiles.can_decide_on(user, row["user_id"])
    return {
        "is_mine": row["user_id"] == user["id"],
        "my_reactions": row.get("mine", []),
        "hidden_reports": row["reports"] if told else None,
        "author_mute": (mutes or {}).get(row["user_id"]),
    }


def _writable(room: dict[str, Any], user: dict[str, Any], what: str) -> None:
    """Raises Refused if this user can't write or react here now."""
    if room["state"] == "read_only":
        raise Refused("This room is read-only right now.")
    if room["kind"] == "club" and room["id"] not in _joined(user["id"]):
        raise Refused(f"Join this room to {what} in it.")


def messages(user: dict[str, Any], room_id: int, before: int | None) -> dict[str, Any]:
    """The room, and its latest messages or those before a message, newest first."""
    row = _open_room("id", room_id)
    joined = row["kind"] == "club" and room_id in _joined(user["id"])
    moderator = profiles.can_moderate(user)
    params = {"viewer": user["id"], "room": room_id, "moderator": moderator, "before": before, "page": PAGE}
    page = supabase.rpc("chat_page", params).execute().data
    authors = {i: _author({"id": i, **a}, a["hidden"]) for i, a in page["authors"].items()}
    mutes = moderation.author_mutes() if moderator else None
    shown = [{**_message(m, authors[m["user_id"]]), **_own_view(m, user, mutes)} for m in page["messages"]]
    return {"room": _room(row, user, joined), "messages": shown, "more": len(shown) == PAGE, "muted_until": moderation.muted_until(user["id"])}


def post(user: dict[str, Any], room_id: int, body: str) -> dict[str, Any]:
    row = _open_room("id", room_id)
    _writable(row, user, "write")
    author = _author(user, profiles.is_hidden(user["id"]))  # before saving: an error after it would look as if nothing was posted
    saved = supabase.table("chat_messages").insert({"room_id": room_id, "user_id": user["id"], "body": body}).execute().data[0]
    message = _message(saved, author)
    if user["id"] in _typists:
        community_live.typing(room_id, person_key(user["id"], room_id), None)
    community_live.add(room_id, message)
    return {**message, **_own_view(saved, user)}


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


# -- typing ----------------------------------------------------------------------------------
# User id: when they were checked, the room, and the name to show, None if nothing is shown. Only here, for as long as someone types.
_typists: dict[str, tuple[float, dict[str, Any], str | None]] = {}


def typing_lately(user_id: str) -> bool:
    """Whether they were found to be able to write somewhere just now, so that not every "is typing" asks the database."""
    known = _typists.get(user_id)
    return known is not None and time.monotonic() - known[0] < TYPIST_SECONDS


def typing(user: dict[str, Any], room_id: int) -> None:
    """Tell the room's other listeners that someone is typing. Nothing is stored. Not in a room with nobody else or with too many
    people online, and not while that isn't known. Raises NoSuchRoom, Refused and moderation.Muted, as for writing."""
    known = _typists.get(user["id"]) if typing_lately(user["id"]) else None
    if known is None or known[1]["id"] != room_id:
        room = _open_room("id", room_id)
        _writable(room, user, "write")
        moderation.refuse_muted(user["id"])
        name = _author(user, profiles.is_hidden(user["id"]))["author_name"] if switches()["typing"] else None
        for old in [i for i in list(_typists) if not typing_lately(i)]:
            _typists.pop(old, None)
        known = _typists[user["id"]] = (time.monotonic(), room, name)
    _, room, name = known
    if name and 2 <= (community_online.counter()(room) or 0) <= TYPING_UP_TO:
        community_live.typing(room_id, person_key(user["id"], room_id), name)


# -- other people's messages: reactions, reports, fan cards ------------------------------------------
def _find(user: dict[str, Any], message_id: int) -> tuple[dict[str, Any], dict[str, Any]]:
    """A message that this user can see, and its room. Raises NoSuchMessage, or Refused if the room is closed."""
    rows = supabase.table("chat_messages").select("*").eq("id", message_id).limit(1).execute().data
    if not rows or (rows[0]["hidden_at"] and rows[0]["user_id"] != user["id"] and not profiles.can_moderate(user)):
        raise NoSuchMessage()
    return rows[0], _open_room("id", rows[0]["room_id"])


def _add(table: str, row: dict[str, Any], what: str) -> None:
    """Add a reaction or report, one per person and message: another reaction replaces the first. The database refuses the
    user's own messages."""
    try:
        supabase.table(table).upsert(row, on_conflict="message_id,user_id").execute()
    except APIError as exc:
        if exc.code == "23503":  # deleted at this moment
            raise NoSuchMessage() from exc
        if "own message" in (exc.message or ""):
            raise Refused(f"You can only {what} other people’s messages.") from exc
        raise


def set_reaction(user: dict[str, Any], message_id: int, emoji: str, on: bool) -> dict[str, Any]:
    """Give a reaction (as emoji.reaction() names it), instead of any other they gave this message, or take it back. Returns
    the message's numbers of reactions. Taking back is always possible."""
    message, room = _find(user, message_id)
    if on:
        _writable(room, user, "react")
        _add("chat_reactions", {"message_id": message_id, "user_id": user["id"], "emoji": emoji}, "react to")
    else:
        supabase.table("chat_reactions").delete().eq("message_id", message_id).eq("user_id", user["id"]).eq("emoji", emoji).execute()
    counts = community_live.reaction_counts([message_id])[message_id]
    community_live.reacted(message["room_id"], message_id)
    return {"id": message_id, "reactions": counts}


def report(user: dict[str, Any], message_id: int) -> None:
    """Also possible without joining the room, and while it is read-only. If this one hides the message, it disappears from
    open pages; those of its author and of moderators ask for it again and keep it."""
    message, _ = _find(user, message_id)
    _add("chat_reports", {"message_id": message_id, "user_id": user["id"]}, "report")
    if message["hidden_at"]:
        return
    rows = supabase.table("chat_messages").select("hidden_at").eq("id", message_id).limit(1).execute().data
    if rows and rows[0]["hidden_at"]:
        community_live.remove(message["room_id"], message_id)


def author_id(user: dict[str, Any], message_id: int) -> str:
    """Whose message it is, for their fan card: a user id, never for an answer. Raises NoSuchMessage, also for the app's own."""
    message, _ = _find(user, message_id)
    if message["user_id"] is None:
        raise NoSuchMessage()
    return message["user_id"]
