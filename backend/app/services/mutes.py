"""Muting someone for a while, from one of their comments or messages: they can't post or edit comments, or write and react
in Community, until it ends. moderation.refuse_muted() enforces it.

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


def mute(moderator: dict[str, Any], comment_id: int, hours: int) -> dict[str, Any]:
    """Mute the comment's author: see mute_author. Also returns the `comment`. Raises NoSuchComment."""
    comment = comments.stored(comment_id)
    done = mute_author(moderator, comments.log_columns(comment), hours)
    if done is None:
        raise comments.NoSuchComment()
    return {**done, "comment": comment}


def mute_author(moderator: dict[str, Any], about: dict[str, Any], hours: int) -> dict[str, Any] | None:
    """Mute someone from now, instead of any mute they have, and log it. `about`: what the log keeps of what they wrote,
    with their `target_user_id`. Returns the mute's `id` and `muted_until`, and whether they were muted `before`; None if
    their account is gone. Raises MuteError."""
    author_id = about["target_user_id"]
    if author_id == moderator["id"]:
        raise MuteError("You can't mute yourself.")
    author = roles.account(author_id)
    if author is None:
        return None
    if profiles.can_moderate(author):
        raise MuteError("This person is an admin or a moderator, so they can't be muted.")
    before = moderation.is_muted(author_id)
    now = _now()
    until = (now + timedelta(hours=hours)).isoformat()
    mute_row = {"user_id": author_id, "created_at": now.isoformat(), "muted_until": until}
    saved: list[dict[str, Any]] = []

    def save() -> list[dict[str, Any]]:
        saved.extend(supabase.table("user_mutes").upsert(mute_row, on_conflict="user_id").execute().data)
        return saved

    moderation.logged(moderator["id"], "mute", {**about, "muted_until": until}, save)
    return {"id": saved[0]["id"], "muted_until": until, "before": before}


def change(moderator_id: str, mute_id: int, hours: int) -> dict[str, Any] | None:
    """Let a mute last this long from now instead, and log it as a mute. Returns the mute, or None if there is
    no such mute, or it is over."""
    rows = [m for m in moderation.current_mutes() if m["id"] == mute_id]
    if not rows:
        return None
    now = _now()
    until = (now + timedelta(hours=hours)).isoformat()
    changes = {"created_at": now.isoformat(), "muted_until": until}
    done = moderation.logged(
        moderator_id,
        "mute",
        {"target_user_id": rows[0]["user_id"], "muted_until": until},
        lambda: supabase.table("user_mutes").update(changes).eq("id", mute_id).execute().data,
    )
    return {**rows[0], **changes} if done else None


def end(moderator_id: str, mute_id: int) -> dict[str, Any] | None:
    """End a mute now, and log it. Returns the mute, or None if there is no such mute, or it is over."""
    rows = [m for m in moderation.current_mutes() if m["id"] == mute_id]
    if not rows:
        return None
    done = moderation.logged(
        moderator_id,
        "unmute",
        {"target_user_id": rows[0]["user_id"]},
        lambda: supabase.table("user_mutes").delete().eq("id", mute_id).execute().data,
    )
    return rows[0] if done else None
