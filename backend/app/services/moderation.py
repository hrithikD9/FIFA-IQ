"""The moderation log and mutes (supabase_moderation_log.sql).

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Callable

from postgrest.exceptions import APIError
from supabase_auth.errors import AuthApiError

from app.database import supabase
from app.services.paging import all_rows

LATEST = 200


class Muted(Exception):
    """The person can't post or edit comments now; the message is safe to show."""


def logged(actor_id: str, action: str, about: dict[str, Any], act: Callable[[], Any]) -> bool:
    """Do something to a comment or user and log it; `about` is the entry's other columns.
    False, and no entry, if `act` returns nothing: there was nothing to do.

    The entry is written first, so nothing happens unlogged, and taken back if Supabase refuses. After
    a lost connection it stays: the change may have been made."""
    entry_id = supabase.table("moderation_log").insert({"actor_id": actor_id, "action": action, **about}).execute().data[0]["id"]

    def take_back() -> None:
        supabase.table("moderation_log").delete().eq("id", entry_id).execute()

    try:
        done = bool(act())
    except (APIError, AuthApiError):
        take_back()
        raise
    if not done:
        take_back()
    return done


def latest() -> list[dict[str, Any]]:
    return supabase.table("moderation_log").select("*").order("id", desc=True).limit(LATEST).execute().data


def current_mutes() -> list[dict[str, Any]]:
    """The mutes that haven't ended, the first to end first."""
    now = datetime.now(timezone.utc).isoformat()
    return all_rows(lambda: supabase.table("user_mutes").select("*").gte("muted_until", now).order("muted_until").order("id"))


def author_mutes() -> dict[str, dict[str, Any]]:
    """Each muted person's mute by user id, as moderators see it on comments: its `id` (to end or change it) and `muted_until`."""
    return {m["user_id"]: {"id": m["id"], "muted_until": m["muted_until"]} for m in current_mutes()}


def muted_until(user_id: str) -> str | None:
    """When this person's mute ends; None if they aren't muted."""
    now = datetime.now(timezone.utc).isoformat()
    rows = supabase.table("user_mutes").select("muted_until").eq("user_id", user_id).gte("muted_until", now).limit(1).execute().data
    return rows[0]["muted_until"] if rows else None


def is_muted(user_id: str) -> bool:
    return muted_until(user_id) is not None


def refuse_muted(user_id: str) -> None:
    """Raises Muted, saying about how long it still takes (as mutedText in frontend/src/utils/comments.js)."""
    until = muted_until(user_id)
    if until is None:
        return
    minutes = max(1, int((datetime.fromisoformat(until) - datetime.now(timezone.utc)).total_seconds() / 60 + 0.5))
    if minutes < 60:
        n, unit = minutes, "minute"
    elif minutes < 48 * 60:
        n, unit = int(minutes / 60 + 0.5), "hour"
    else:
        n, unit = int(minutes / (24 * 60) + 0.5), "day"
    raise Muted(f"A moderator has paused your commenting. You can post again in about {n} {unit}{'' if n == 1 else 's'}.")
