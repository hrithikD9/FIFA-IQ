"""Tells a comment's author when someone likes it.

One unread notification per comment: later likes are added to it ("Rahim and 3 others
liked your comment"), and once it has been read the next like starts a new one. Each
person counts once per comment, also when they unlike it and like it again: that is
remembered in notifier_state, which only this backend can read, because everything in a
notifications row reaches the author's browser.
"""

from __future__ import annotations

import logging
from typing import Any

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import comments
from app.services.football import FootballService
from app.services.notifier import Notifier, _name
from app.services.providers import ProviderError

logger = logging.getLogger(__name__)

KIND = "comment_like"
_TRIES = 5  # when likes arrive at the same moment


def _start(comment_id: int, liker_id: str) -> dict[str, Any] | None:
    """The comment, if its author should hear about this like."""
    rows = supabase.table("match_comments").select("id, parent_id, user_id, external_match_id").eq("id", comment_id).limit(1).execute().data
    if not rows:
        return None  # deleted meanwhile
    author = rows[0]["user_id"]
    if Notifier._load_prefs([author]).get(author, {}).get(KIND) is False:
        return None
    # Returns the row only if it is new, so two requests can't both go on.
    first = supabase.table("notifier_state").upsert(
        {"key": f"like:{comment_id}:{liker_id}", "value": True}, on_conflict="key", ignore_duplicates=True
    ).execute().data  # fmt: skip
    return rows[0] if first else None


def title(name: str, others: int, teams: str, did: str = "liked") -> str:
    who = name if not others else f"{name} and {others} other{'s' if others > 1 else ''}"
    return f"{who} {did} your comment{teams}"


def teams_text(match: dict[str, Any]) -> str:
    """The match, as in "liked your comment on Barça vs Real Sociedad". Empty while a team isn't known."""
    home, away = _name(match.get("home_team")), _name(match.get("away_team"))
    return f" on {home} vs {away}" if home and away else ""


def _deliver(comment: dict[str, Any], name: str, teams: str) -> None:
    author, key = comment["user_id"], f"like:{comment['id']}:"
    for _ in range(_TRIES):
        found = (
            supabase.table("notifications").select("id, title, data, read_at").eq("user_id", author)
            .like("dedupe_key", f"{key}%").order("id", desc=True).limit(1).execute().data
        )  # fmt: skip
        last = found[0] if found else None
        if last and not last["read_at"]:
            likers = last["data"]["likers"] + 1
            changes = {"title": title(name, likers - 1, teams), "data": {"likers": likers}}
            # Only if it is still unread and as it was read above; the title has the count in it.
            saved = supabase.table("notifications").update(changes).eq("id", last["id"]).eq("title", last["title"]).is_("read_at", "null")
        else:
            row = {
                "user_id": author,
                "kind": KIND,
                "title": title(name, 0, teams),
                "link": comments.link(comment),
                "data": {"likers": 1},
                "dedupe_key": f"{key}{last['id'] if last else 0}",  # the same for likes at the same moment
            }
            saved = supabase.table("notifications").upsert(row, on_conflict="user_id,dedupe_key", ignore_duplicates=True)
        if saved.execute().data:
            return
    logger.warning("Like notification: gave up after %d tries", _TRIES)


async def notify(svc: FootballService, comment_id: int, liker: dict[str, Any]) -> None:
    """Runs after the like was answered: a failure here is logged and changes nothing for the user."""
    try:
        comment = await run_in_threadpool(_start, comment_id, liker["id"])
        if comment is None:
            return
        try:
            teams = teams_text(await svc.match(comment["external_match_id"]))
        except ProviderError:
            teams = ""
        name = (await run_in_threadpool(comments.shown_author, liker))["author_name"]
        await run_in_threadpool(_deliver, comment, name, teams)
    except Exception as exc:
        logger.warning("Like notification failed: %s", exc, exc_info=True)
