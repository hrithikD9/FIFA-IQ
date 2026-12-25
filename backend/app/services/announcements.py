"""Announcements from an admin: a notification of the kind `announcement` for each person, which the app opens in
a box (NoticeBox.jsx). There is no setting to turn it off. The moderation log keeps who sent what, and to whom.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Any, Callable, Literal

from app.database import supabase
from app.services import comments, moderation, profiles, roles

KIND = "announcement"
MAX_TITLE, MAX_MESSAGE = 80, 500
REPEAT_WINDOW = timedelta(minutes=10)
Audience = Literal["everyone", "moderators", "user"]

_one_at_a_time = Lock()  # so a double click finds the first one in the log (the backend runs a single worker)


class AnnouncementError(ValueError):
    """The title or message can't be sent; the message is safe to show."""


def _clean(text: str, what: str, limit: int) -> str:
    if not text:
        raise AnnouncementError(f"Write a {what} first.")
    if len(text) > limit:
        raise AnnouncementError(f"The {what} can be at most {limit} characters.")
    return text


def _logged_lately(entry: dict[str, Any]) -> int | None:
    """The log's id for this same announcement, if it was sent within REPEAT_WINDOW."""
    since = (datetime.now(timezone.utc) - REPEAT_WINDOW).isoformat()
    rows = supabase.table("moderation_log").select("*").eq("action", entry["action"]).gte("created_at", since).execute().data
    return next((r["id"] for r in rows if all(r[k] == entry[k] for k in ("target_user_id", "comment_text"))), None)


def send(
    admin_id: str, audience: Audience, user_id: str | None, title: str, message: str, accounts: Callable[[], list[dict[str, Any]]]
) -> dict[str, Any]:
    """Send it and log it. `accounts` gets every account; "moderators" includes admins. Returns how many `people` it is
    for, and whether it was `already_sent`: then nobody gets it twice, and anyone the first try missed gets it now."""
    # Asked again: the signed-in identity may be up to a minute old.
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    title = _clean(" ".join(comments.tidy(title).split()), "title", MAX_TITLE)
    message = _clean(comments.tidy(message), "message", MAX_MESSAGE)
    if user_id is not None:
        if roles.account(user_id) is None:
            raise roles.NoSuchUser()
        people = [user_id]
    else:
        people = [u["id"] for u in accounts() if audience == "everyone" or profiles.can_moderate(u)]

    entry = {"action": f"announce_{audience}", "target_user_id": user_id, "comment_text": f"{title}\n\n{message}"}

    def deliver() -> bool:
        """In one request, so either everyone gets it or nobody does."""
        note = {"kind": KIND, "title": title, "body": message, "data": {}, "dedupe_key": f"{KIND}:{_logged_lately(entry)}"}
        rows = [{"user_id": i, **note} for i in people]
        supabase.table("notifications").upsert(rows, on_conflict="user_id,dedupe_key", ignore_duplicates=True).execute()
        return True

    with _one_at_a_time:
        already_sent = _logged_lately(entry) is not None
        if already_sent:
            deliver()
        else:
            moderation.logged(admin_id, entry["action"], {k: v for k, v in entry.items() if k != "action"}, deliver)
    return {"people": len(people), "already_sent": already_sent}
