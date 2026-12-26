"""Asking for a chat room for a club that isn't in our team list and has no room yet (chat_requests in supabase_community.sql).

A person has one open request per club. Admins see each club once, with how many people asked and when, never who, and
approve or decline them all together. Everyone who asked gets a notice. Nobody is put into the new room.

`clubs` in all functions: the clubs in our team list.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import logging
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Literal

from postgrest.exceptions import APIError

from app.database import supabase
from app.services import account_list, account_notices, comments, community, moderation, profiles, roles
from app.services.community import Refused
from app.services.football import normalize_name
from app.services.paging import all_rows
from app.services.word_filter import is_blocked

logger = logging.getLogger(__name__)

MIN_NAME, MAX_NAME = 2, 60  # the same as in the database
A_DAY = 3  # new requests per person in 24 hours
_JOINERS = "\u200c\u200d"  # invisible, but Bangla words need them
_FOOTBALL_CLUB = {"fc", "cf", "afc", "এফসি"}  # left out by many. Not "sc" or "ac": Barcelona SC isn't FC Barcelona

Decision = Literal["approved", "declined"]


class BadName(ValueError):
    """Not a name for a club; the text is safe to show."""


class NoSuchRequest(Exception):
    """The request isn't there (any more), or isn't this person's."""


class DailyLimit(Exception):
    """This person has asked for enough clubs today."""


def clean_name(text: str) -> str:
    """The club's name as it is saved, on one line. The word filter is the one for comments. Raises BadName."""
    text = "".join(c for c in comments.tidy(text) if c in _JOINERS or unicodedata.category(c) != "Cf")
    text = " ".join(text.split())
    if not club_key(text):
        raise BadName("Write the club’s name first.")
    if not MIN_NAME <= len(text) <= MAX_NAME:
        raise BadName(f"A club’s name has {MIN_NAME} to {MAX_NAME} characters.")
    if is_blocked(text):
        raise BadName("This name has a word that isn’t allowed here. Please change it and try again.")
    return text


def club_key(name: str) -> str:
    """The name in one form, the same for "Al-Nassr F.C." and "al nassr". Empty without a letter or digit."""
    kept = ""
    for char in normalize_name(name):
        category = unicodedata.category(char)
        # M: Bangla vowel signs are part of the word.
        kept += char if category[0] in "LMN" else "" if category == "Cf" or char in ".'’" else " "
    words = [w for w in kept.split() if any(unicodedata.category(c)[0] in "LN" for c in w)]  # an emoji can leave a mark of its own
    return " ".join([w for w in words if w not in _FOOTBALL_CLUB] or words)


def _rooms_called(key: str, rows: list[dict[str, Any]], clubs: list[dict[str, Any]]) -> list[tuple[dict[str, Any], str]]:
    """The club rooms with this name, also those that are only made when someone opens them, and what they are called."""
    named = community.named_rooms(rows, clubs)
    return [(row, names[1] if row["club_id"] and names[1] else names[0]) for row, names in named if key in {club_key(n or "") for n in names}]


def _own(row: dict[str, Any]) -> dict[str, Any]:
    return {k: row[k] for k in ("id", "name", "created_at")}


def open_of(user_id: str) -> list[dict[str, Any]]:
    """The person's own open requests, the latest first."""
    rows = supabase.table("chat_requests").select("*").eq("user_id", user_id).is_("decision", "null").order("id", desc=True).execute().data
    return [_own(r) for r in rows]


def ask(user: dict[str, Any], name: str, clubs: list[dict[str, Any]]) -> dict[str, Any]:
    """Save the request, unless the club has a room or is in our team list: then nothing is saved and `rooms` has it (two
    clubs can have the same short form). Raises Refused and DailyLimit."""
    key = club_key(name)
    rows, joined = community.every_room(user)
    called = _rooms_called(key, rows, clubs)
    if called:
        rooms = community.as_seen([row for row, _ in called], user, joined)
        if not rooms:
            raise Refused(f"“{called[0][1]}” has a room, but it is closed.")
        return {"request": None, "rooms": rooms}
    day_ago = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    mine = supabase.table("chat_requests").select("*").eq("user_id", user["id"]).gte("created_at", day_ago).execute().data
    if len(mine) >= A_DAY and not any(r["name_key"] == key and not r["decision"] for r in mine):
        raise DailyLimit()
    try:
        saved = supabase.table("chat_requests").insert({"user_id": user["id"], "name": name, "name_key": key}).execute().data[0]
    except APIError as exc:
        if exc.code == "23505":  # one open request per person and club
            raise Refused("You have already asked for this club.") from exc
        raise
    return {"request": _own(saved), "rooms": []}


def take_back(user_id: str, request_id: int) -> None:
    """Delete an open request of this person. Raises NoSuchRequest."""
    if not supabase.table("chat_requests").delete().eq("id", request_id).eq("user_id", user_id).is_("decision", "null").execute().data:
        raise NoSuchRequest()


# -- for admins ------------------------------------------------------------------------------
def overview() -> list[dict[str, Any]]:
    """Each club that people ask for, those wanted by most first. `name` is the spelling used most, `other_names` the others."""
    by_club: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in all_rows(lambda: supabase.table("chat_requests").select("id, name, name_key, created_at").is_("decision", "null").order("id")):
        by_club[r["name_key"]].append(r)
    found = []
    for key, rows in by_club.items():
        name, *others = [n for n, _ in Counter(r["name"] for r in rows).most_common()]
        found.append(
            {"key": key, "name": name, "other_names": others, "people": len(rows), "first_asked_at": rows[0]["created_at"], "last_asked_at": rows[-1]["created_at"]}
        )
    return sorted(found, key=lambda c: (-c["people"], c["first_asked_at"]))


def _set(key: str, decision: Decision) -> list[dict[str, Any]]:
    """Decide all open requests for a club. Returns them: none if another admin was faster."""
    return supabase.table("chat_requests").update({"decision": decision}).eq("name_key", key).is_("decision", "null").execute().data


def decide(admin_id: str, key: str, decision: Decision, name: str | None, clubs: list[dict[str, Any]]) -> dict[str, Any]:
    """Approve or decline everyone's requests for a club, and log it. `name`: what the new room is called, only to approve.
    Returns the decided `requests` and the new `room_id`, or null. Raises NotAnAdmin, NoSuchRequest and Refused."""
    # Asked again: the signed-in identity may be up to a minute old.
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    club = next((c for c in overview() if c["key"] == key), None)
    if club is None:
        raise NoSuchRequest()
    name = (name if decision == "approved" else None) or club["name"]
    if decision == "approved":
        rows = all_rows(lambda: supabase.rpc("chat_room_list", {}).order("id"))
        if called := _rooms_called(club_key(name), rows, clubs):
            room, its_name = called[0]
            more = "It is closed: you can open it again under “Rooms”." if room["state"] == "closed" else "People find it with the search."
            raise Refused(f"“{its_name}” already has a room. {more}")
    decided: list[dict[str, Any]] = []
    made: list[dict[str, Any]] = []

    def act() -> bool:
        # Only open ones: none are left if another admin was faster.
        change = supabase.table("chat_requests").update({"decision": decision}).eq("name_key", key).is_("decision", "null")
        decided.extend(change.execute().data)
        if decided and decision == "approved":
            try:
                made.extend(supabase.table("chat_rooms").insert({"kind": "club", "name": name, "name_key": club_key(name)}).execute().data)
            except Exception:  # no room: the requests are open again
                supabase.table("chat_requests").update({"decision": None}).in_("id", [r["id"] for r in decided]).execute()
                raise
        return bool(decided)

    try:
        done = moderation.logged(admin_id, f"request_{decision}", {"room_name": name}, act)
    except APIError as exc:
        if exc.code == "23505":  # another admin made it at the same moment
            raise Refused(f"“{name}” already has a room. People find it with the search.") from exc
        raise
    if not done:
        raise NoSuchRequest()
    return {"requests": decided, "name": name, "room_id": made[0]["id"] if made else None}


def tell(done: dict[str, Any], load_accounts: Callable[[], list[dict[str, Any]]]) -> None:
    """A notice for everyone who asked, with their own spelling. Not for people who can't see Community any more: they
    shouldn't hear of it. Runs after the answer."""
    try:
        accounts = account_list.by_id([r["user_id"] for r in done["requests"]], load_accounts)
        seen_by = community.SEEN_BY[community.visible_to()]
    except Exception as exc:
        logger.warning("Community requests: nobody was told (%s: %s)", type(exc).__name__, exc)
        return
    for r in done["requests"]:
        if r["user_id"] in accounts and profiles.role(accounts[r["user_id"]]) in seen_by:
            account_notices.room_request_decided(r["user_id"], r["name"], done["name"], done["room_id"])
