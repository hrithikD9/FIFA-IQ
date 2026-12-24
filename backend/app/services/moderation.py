"""The moderation log (supabase_moderation_log.sql): who did what to which comment or user.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from typing import Any, Callable

from postgrest.exceptions import APIError

from app.database import supabase

LATEST = 200


def logged(moderator_id: str, action: str, comment: dict[str, Any], act: Callable[[], Any]) -> bool:
    """Do something to a comment and log it. False, and no entry, if `act` returns nothing: there was nothing to do.

    The entry is written first, so nothing happens unlogged, and taken back if the database refuses. After
    a lost connection it stays: the change may have been made."""
    entry = {
        "actor_id": moderator_id,
        "action": action,
        "target_user_id": comment["user_id"],
        "comment_id": comment["id"],
        "external_match_id": comment["external_match_id"],
        "comment_text": comment["body"],
    }
    entry_id = supabase.table("moderation_log").insert(entry).execute().data[0]["id"]

    def take_back() -> None:
        supabase.table("moderation_log").delete().eq("id", entry_id).execute()

    try:
        done = bool(act())
    except APIError:
        take_back()
        raise
    if not done:
        take_back()
    return done


def latest() -> list[dict[str, Any]]:
    return supabase.table("moderation_log").select("*").order("id", desc=True).limit(LATEST).execute().data
