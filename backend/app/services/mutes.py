"""Muting someone for a while, from one of their comments: they can't post or edit comments until it ends.
moderation.refuse_muted() enforces it.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from app.database import supabase
from app.services import comments, moderation, profiles, roles


class MuteError(ValueError):
    """This person can't be muted; the message is safe to show."""


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def mute(moderator: dict[str, Any], comment_id: int, hours: int) -> str:
    """Mute the comment's author from now, instead of any mute they have, and log it. Returns when it ends.
    Raises NoSuchComment."""
    comment = comments.stored(comment_id)
    author_id = comment["user_id"]
    if author_id == moderator["id"]:
        raise MuteError("You can't mute yourself.")
    author = roles.account(author_id)
    if author is None:
        raise comments.NoSuchComment()
    if profiles.can_moderate(author):
        raise MuteError("This person is an admin or a moderator, so they can't be muted.")
    now = _now()
    until = (now + timedelta(hours=hours)).isoformat()
    mute_row = {"user_id": author_id, "created_at": now.isoformat(), "muted_until": until}
    moderation.logged(
        moderator["id"],
        "mute",
        {**comments.log_columns(comment), "muted_until": until},
        lambda: supabase.table("user_mutes").upsert(mute_row, on_conflict="user_id").execute().data,
    )
    return until


def current() -> list[dict[str, Any]]:
    """The mutes that haven't ended, the first to end first."""
    return supabase.table("user_mutes").select("*").gte("muted_until", _now().isoformat()).order("muted_until").execute().data


def end(moderator_id: str, mute_id: int) -> bool:
    """End a mute now, and log it. False if there is no such mute, or it is over."""
    rows = [m for m in current() if m["id"] == mute_id]
    return bool(rows) and moderation.logged(
        moderator_id,
        "unmute",
        {"target_user_id": rows[0]["user_id"]},
        lambda: supabase.table("user_mutes").delete().eq("id", mute_id).execute().data,
    )
