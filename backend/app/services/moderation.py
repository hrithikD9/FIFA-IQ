"""The moderation log and mutes (supabase_moderation_log.sql).

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Callable

from postgrest.exceptions import APIError
from supabase_auth.errors import AuthApiError

from app.database import supabase

LATEST = 200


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


def is_muted(user_id: str) -> bool:
    now = datetime.now(timezone.utc).isoformat()
    return bool(supabase.table("user_mutes").select("user_id").eq("user_id", user_id).gte("muted_until", now).limit(1).execute().data)
