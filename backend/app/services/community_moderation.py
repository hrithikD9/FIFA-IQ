"""Moderating Community (community.py), by the rules for comments: moderators decide on other people's messages, not on
their own; admins on all. Nobody mutes an admin or a moderator. Every action goes into the log with the room's name.
Also what admins see of Community on /admin.

`clubs` in all functions: the names of the clubs in our team list by id, because their rooms have no name of their own.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Literal

from app.database import supabase
from app.services import account_list, comments, community, community_live, community_online, moderation, mutes, profiles
from app.services.community import NoSuchMessage, NoSuchRoom, Refused, room_name
from app.services.paging import all_rows

State = Literal["open", "read_only", "closed"]


class OwnMessage(Exception):
    """A moderator can't decide on their own message."""


class AdminsOnly(Exception):
    """Only admins close a room or open a closed one."""


def overview(clubs: dict[int, str], load_accounts: Callable[[], list[dict[str, Any]]]) -> dict[str, Any]:
    """Who can see Community, how many `people` that is for each choice, and every room (General, matches, then the
    busiest clubs)."""
    week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    rows = community.all_rooms()
    asked = supabase.rpc("chat_match_numbers", {}).execute().data if any(r["kind"] == "match" for r in rows) else []
    answers = {a["room_id"]: a for a in asked}
    # Counted in the database: one number per room.
    counted = all_rows(lambda: supabase.table("chat_rooms").select("id, chat_messages(count)").gte("chat_messages.created_at", week_ago).order("id"))
    messages = {r["id"]: r["chat_messages"][0]["count"] for r in counted}

    def match_numbers(room: dict[str, Any]) -> dict[str, Any]:
        answered = {k: answers.get(room["id"], {}).get(k, 0) for k in ("invited", "joined", "not_now")}
        return {"kickoff": room["kickoff"], "followed": room["external_match_id"] is not None, **community.match_details(room), **answered}

    online = community_online.counter()
    roles = Counter(profiles.role(u) for u in account_list.everyone(load_accounts))
    rooms = [
        {
            **{k: r[k] for k in ("id", "kind", "state", "club_id")},
            "name": room_name(r, clubs),
            "members": r["members"] if r["kind"] == "club" else None,
            "online": online(r),
            "messages_7d": messages.get(r["id"], 0),
            **(match_numbers(r) if r["kind"] == "match" else {}),
        }
        for r in rows
    ]
    kinds = ("general", "match", "club")
    rooms.sort(key=lambda r: (kinds.index(r["kind"]), -r["messages_7d"], -(r["members"] or 0), r["name"]))
    return {
        "visible_to": community.visible_to(),
        "switches": community.switches(),
        "people": {choice: sum(roles[role] for role in seen_by) for choice, seen_by in community.SEEN_BY.items()},
        "rooms": rooms,
    }


def reported(moderator: dict[str, Any], clubs: dict[int, str], load_accounts: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """The reported messages this moderator may decide on: see comments.reported_in. With the author's name as others see it."""
    # Too old messages may still be there: the clean-up runs only while the server is awake.
    oldest = datetime.now(timezone.utc) - timedelta(days=community.KEPT_DAYS)
    found = [
        (m, about)
        for m, about in comments.reported_in(moderator, "chat_messages", "chat_reports", "message_id", "user_id")
        if datetime.fromisoformat(m["created_at"]) > oldest
    ]
    if not found:
        return []
    rooms = {r["id"]: r for r in supabase.table("chat_rooms").select("*").in_("id", list({m["room_id"] for m, _ in found})).execute().data}
    accounts = account_list.by_id([m["user_id"] for m, _ in found], load_accounts)
    texts = community.texts([m for m, _ in found])

    def name(user_id: str, hidden: bool) -> str:
        return profiles.shown_name(user_id, None) if hidden or user_id not in accounts else comments.display_name(accounts[user_id])

    return [
        {
            **{k: m[k] for k in ("id", "room_id", "created_at")},
            "body": texts[m["id"]]["body"],
            "room_name": room_name(rooms[m["room_id"]], clubs),
            "author_name": name(m["user_id"], about["author_hidden"]),
            **about,
        }
        for m, about in found
        if m["room_id"] in rooms
    ]


def _find(message_id: int, clubs: dict[int, str]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Any message, also in a closed room, and what the log keeps of it. Raises NoSuchMessage."""
    rows = supabase.table("chat_messages").select("*").eq("id", message_id).limit(1).execute().data
    rooms = supabase.table("chat_rooms").select("*").eq("id", rows[0]["room_id"]).limit(1).execute().data if rows else []
    if not rooms:
        raise NoSuchMessage()
    message = {**rows[0], "body": community.texts(rows)[message_id]["body"]}
    about = {"target_user_id": message["user_id"], "chat_message_id": message_id, "room_name": room_name(rooms[0], clubs), "comment_text": message["body"]}
    return message, about


def _decide(moderator: dict[str, Any], action: str, message_id: int, clubs: dict[int, str], act: Callable[[], Any]) -> tuple[dict[str, Any], str, bool]:
    """Do it and log it. Returns the message as it was, its room's name, and whether there was anything to do."""
    message, about = _find(message_id, clubs)
    if not profiles.can_decide_on(moderator, message["user_id"]):
        raise OwnMessage()
    return message, about["room_name"], moderation.logged(moderator["id"], action, about, act)


def remove(moderator: dict[str, Any], message_id: int, clubs: dict[int, str]) -> tuple[dict[str, Any], str]:
    """Delete anyone's message, with its reactions and reports; it disappears from open pages. Returns it as it was, and its
    room's name. Raises NoSuchMessage and OwnMessage."""
    message, name, done = _decide(
        moderator, "remove_message", message_id, clubs, lambda: supabase.table("chat_messages").delete().eq("id", message_id).execute().data
    )
    if not done:
        raise NoSuchMessage()
    community_live.remove(message["room_id"], message_id)
    return message, name


def keep(moderator: dict[str, Any], message_id: int, clubs: dict[int, str]) -> None:
    """Clear a message's reports. If they had hidden it, everyone sees it again (a database trigger), also on open pages.
    Raises NoSuchMessage and OwnMessage."""
    message, _, _ = _decide(
        moderator, "keep_message", message_id, clubs, lambda: supabase.table("chat_reports").delete().eq("message_id", message_id).execute().data
    )
    if message["hidden_at"]:
        community_live.restore(message["room_id"], message_id)


def mute(moderator: dict[str, Any], message_id: int, hours: int, clubs: dict[int, str]) -> dict[str, Any]:
    """Mute a message's author: see mutes.mute_author. Also returns the `message`. Raises NoSuchMessage and MuteError."""
    message, about = _find(message_id, clubs)
    done = mutes.mute_author(moderator, about, hours) if message["user_id"] else None  # null: the app's own
    if done is None:
        raise NoSuchMessage()
    return {**done, "message": message}


def set_state(moderator: dict[str, Any], room_id: int, state: State, clubs: dict[int, str]) -> None:
    """Make a room read-only, open it again, or close it. Open pages hear about it at once. The same state again changes
    nothing. Raises NoSuchRoom, AdminsOnly, and Refused if someone else changed it at the same moment."""
    rows = supabase.table("chat_rooms").select("*").eq("id", room_id).limit(1).execute().data
    if not rows:
        raise NoSuchRoom()
    before = rows[0]["state"]
    if "closed" in (before, state) and not profiles.is_admin(moderator):
        raise AdminsOnly()
    if before == state:
        return

    def act() -> bool:
        # Only from the state it was in: a moderator can't open a room that an admin has closed meanwhile.
        change = supabase.table("chat_rooms").update({"state": state}).eq("id", room_id).eq("state", before)
        return moderation.logged(moderator["id"], f"room_{state}", {"room_name": room_name(rows[0], clubs)}, lambda: change.execute().data)

    if state == "closed":
        done = community_live.moving(act)  # the database gives it a new channel
    else:
        done = act()
        community_live.changed(room_id)
    if not done:
        raise Refused("Someone else changed this room at the same moment. Look at it again.")
