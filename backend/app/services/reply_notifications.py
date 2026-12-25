"""Tells people when someone replies to their comment.

The author of the top-level comment is told, and the author of the reply that was answered.
One unread notification per comment, as for likes: it names the latest person, counts the
others ("Rahim and 2 others replied to your comment") and opens the newest reply. Its text is
made again from the replies themselves each time, so nothing else has to be remembered.
"""

from __future__ import annotations

import logging
from typing import Any

from app.database import supabase
from app.services import comments
from app.services.like_notifications import teams_text, title
from app.services.notifier import Notifier
from app.services.paging import all_rows

logger = logging.getLogger(__name__)

KIND = "comment_reply"
_TRIES = 5  # when replies arrive at the same moment
_COLUMNS = "id, parent_id, reply_to_id, user_id, author_name, external_match_id, hidden_at"


def _recipients(reply: dict[str, Any]) -> dict[str, tuple[str, int]]:
    """Who to tell: author id -> the column and id that find the replies to their comment."""
    ids = [i for i in (reply["parent_id"], reply["reply_to_id"]) if i]
    rows = {r["id"]: r for r in supabase.table("match_comments").select(_COLUMNS).in_("id", ids).execute().data}
    parent, answered = rows.get(reply["parent_id"]), rows.get(reply["reply_to_id"])
    if not parent:
        return {}  # deleted meanwhile
    found = {}
    if answered and not parent["hidden_at"]:  # a hidden comment's replies are hidden from others too
        found[answered["user_id"]] = ("reply_to_id", answered["id"])
    found[parent["user_id"]] = ("parent_id", parent["id"])  # once, also when both are theirs
    found.pop(reply["user_id"], None)
    prefs = Notifier._load_prefs(list(found)) if found else {}
    return {author: where for author, where in found.items() if prefs.get(author, {}).get(KIND) is not False}


def _deliver(reply_id: int, author: str, column: str, comment_id: int, teams: str) -> None:
    key = f"reply:{comment_id}:"
    for _ in range(_TRIES):
        found = (
            supabase.table("notifications").select("id, title, link, data, read_at").eq("user_id", author)
            .like("dedupe_key", f"{key}%").order("id", desc=True).limit(1).execute().data
        )  # fmt: skip
        last = found[0] if found else None
        unread = last and not last["read_at"]
        if last and not unread and last["data"]["from"] <= reply_id <= last["data"]["to"]:
            return  # was already in the one they read
        since = min(last["data"]["from"], reply_id) if unread else reply_id
        rows = all_rows(
            lambda: supabase.table("match_comments").select(_COLUMNS).eq(column, comment_id).gte("id", since)
            .is_("hidden_at", "null").order("id", desc=True)
        )  # fmt: skip
        replies = [r for r in rows if r["user_id"] != author]
        if not replies:
            return  # deleted meanwhile
        newest = replies[0]
        others = len({r["user_id"] for r in replies}) - 1
        shown = {
            "title": title(newest["author_name"], others, teams, "replied to"),
            "link": comments.link(newest),
            "data": {"from": since, "to": newest["id"]},
        }
        if unread:
            if all(last[k] == v for k, v in shown.items()):
                return  # a reply at the same moment has done it
            # Only if it is still unread and as it was read above.
            saved = supabase.table("notifications").update(shown).eq("id", last["id"]).eq("title", last["title"]).eq("link", last["link"])
            saved = saved.is_("read_at", "null")
        else:
            row = {"user_id": author, "kind": KIND, **shown, "dedupe_key": f"{key}{last['id'] if last else 0}"}
            saved = supabase.table("notifications").upsert(row, on_conflict="user_id,dedupe_key", ignore_duplicates=True)
        if saved.execute().data:
            return
    logger.warning("Reply notification: gave up after %d tries", _TRIES)


def notify(reply_id: int, match: dict[str, Any]) -> None:
    """Runs after the reply was answered: a failure here is logged and changes nothing for the user."""
    try:
        rows = supabase.table("match_comments").select(_COLUMNS).eq("id", reply_id).limit(1).execute().data
        for author, (column, comment_id) in (_recipients(rows[0]) if rows else {}).items():
            _deliver(reply_id, author, column, comment_id, teams_text(match))
    except Exception as exc:
        logger.warning("Reply notification failed: %s", exc, exc_info=True)
