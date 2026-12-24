"""Match comments (supabase_match_comments.sql). Only this backend writes them.

The author's name, photo and fan tag are stored with each comment, because a Realtime
event carries only that row. Column names are the same here and in Realtime events.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timezone
from typing import Any, Literal

from app.database import supabase
from app.services import profiles
from app.services.word_filter import is_blocked

MAX_BODY = 500
TOP = 2
MAX_REPORTED = 100
Sort = Literal["newest", "liked"]
_FIELDS = ("id", "body", "author_name", "author_avatar", "fan_team_id", "like_count", "created_at", "edited_at")


class CommentError(ValueError):
    """Invalid comment; the message is safe to show."""


class NoSuchComment(Exception):
    """The comment doesn't exist (any more)."""


class OwnComment(Exception):
    """Refused by the database: a like on the user's own comment."""


def clean_body(text: str) -> str:
    """The comment as it is saved. Raises CommentError if it is empty, too long or has a blocked word."""
    text = text.replace("\r\n", "\n")
    text = "".join(c for c in text if c == "\n" or unicodedata.category(c) != "Cc")  # control characters; Postgres refuses NUL
    text = re.sub(r"\n{3,}", "\n\n", text.strip())
    if not any(unicodedata.category(c)[0] not in "ZC" for c in text):  # nothing visible
        raise CommentError("Write a comment first.")
    if len(text) > MAX_BODY:
        raise CommentError(f"Comments can be at most {MAX_BODY} characters.")
    if is_blocked(text):
        raise CommentError("Your comment has a word that isn’t allowed here. Please change it and try again.")
    return text


def _author(user_id: str, name: str | None, avatar: str | None) -> dict[str, Any]:
    if name is None or profiles.impersonates_model(name) or is_blocked(name):
        name = f"Fan {user_id[:4]}"  # as on the leaderboard; never the email
    return {"author_name": name, "author_avatar": avatar}


def display_name(user: dict[str, Any]) -> str:
    """The name shown on the user's comments."""
    return _author(user["id"], profiles.metadata_name(user.get("user_metadata") or {}), None)["author_name"]


def _fan_team(user: dict[str, Any], match: dict[str, Any]) -> int | None:
    """The team in this match the user supports: their favourite, else the one followed first."""
    kind = "national_team" if match.get("is_international") else "club"
    teams = [t["id"] for t in (match.get("home_team"), match.get("away_team")) if t and t.get("id")]
    favourite = (((user.get("user_metadata") or {}).get("favorites") or {}).get(kind) or {}).get("id")
    if favourite in teams:
        return favourite
    rows = (
        supabase.table("follows").select("entity_id").eq("user_id", user["id"]).eq("entity_type", kind)
        .in_("entity_id", teams).order("created_at").order("id").limit(1).execute().data
    )  # fmt: skip
    return rows[0]["entity_id"] if rows else None


def view(row: dict[str, Any], user_id: str, liked: bool = False) -> dict[str, Any]:
    return {**{k: row.get(k) for k in _FIELDS}, "is_mine": row["user_id"] == user_id, "liked_by_me": liked}


def listing(match_id: int, user_id: str, sort: Sort, limit: int) -> dict[str, Any]:
    """The match's top comments, the first `limit` in the chosen order, and how many there are."""

    def fetch(by_likes: bool, n: int) -> Any:
        query = supabase.table("match_comments").select("*", count="exact").eq("external_match_id", match_id)
        if by_likes:
            query = query.order("like_count", desc=True)
        return query.order("id", desc=True).limit(n).execute()

    page = fetch(sort == "liked", limit)
    top = page.data[:TOP] if sort == "liked" else fetch(True, TOP).data
    ids = list({r["id"] for r in (*top, *page.data)})
    likes = supabase.table("comment_likes").select("comment_id").eq("user_id", user_id).in_("comment_id", ids).execute().data if ids else []
    liked = {r["comment_id"] for r in likes}
    return {
        "top": [view(r, user_id, r["id"] in liked) for r in top],
        "comments": [view(r, user_id, r["id"] in liked) for r in page.data],
        "total": page.count or 0,
    }


def create(user: dict[str, Any], match: dict[str, Any], body: str) -> dict[str, Any]:
    name = profiles.metadata_name(user.get("user_metadata") or {})
    row = {
        "external_match_id": match["id"],
        "user_id": user["id"],
        "body": body,
        "fan_team_id": _fan_team(user, match),
        **_author(user["id"], name, profiles.avatar_url(user)),
    }
    return view(supabase.table("match_comments").insert(row).execute().data[0], user["id"])


def edit(user_id: str, comment_id: int, body: str) -> dict[str, Any] | None:
    """The edited comment, or None if the user has no such comment."""
    changes = {"body": body, "edited_at": datetime.now(timezone.utc).isoformat()}
    rows = supabase.table("match_comments").update(changes).eq("id", comment_id).eq("user_id", user_id).execute().data
    return view(rows[0], user_id) if rows else None


def delete(user_id: str, comment_id: int) -> bool:
    """False if the user has no such comment."""
    return bool(supabase.table("match_comments").delete().eq("id", comment_id).eq("user_id", user_id).execute().data)


def update_author(user_id: str, profile: dict[str, Any]) -> None:
    """Show a changed name or photo on the user's earlier comments. `profile` is profiles.view()."""
    author = _author(user_id, profiles.metadata_name(profile), profile["avatar_url"])
    supabase.table("match_comments").update(author).eq("user_id", user_id).execute()


# -- likes and reports ---------------------------------------------------------------------
def _add(table: str, row: dict[str, Any]) -> None:
    """Add a like or report; adding it twice changes nothing."""
    try:
        supabase.table(table).upsert(row, on_conflict=",".join(row), ignore_duplicates=True).execute()
    except Exception as exc:
        if getattr(exc, "code", None) == "23503":  # foreign key: no such comment
            raise NoSuchComment() from exc
        if "own comment" in str(exc):  # the comment_likes_refuse_own trigger
            raise OwnComment() from exc
        raise


def set_like(user_id: str, comment_id: int, liked: bool) -> dict[str, Any]:
    """Like or unlike a comment. Returns its new like count (kept by a database trigger)."""
    if liked:
        _add("comment_likes", {"comment_id": comment_id, "user_id": user_id})
    else:
        supabase.table("comment_likes").delete().eq("comment_id", comment_id).eq("user_id", user_id).execute()
    rows = supabase.table("match_comments").select("like_count").eq("id", comment_id).limit(1).execute().data
    if not rows:
        raise NoSuchComment()
    return {"id": comment_id, "like_count": rows[0]["like_count"], "liked_by_me": liked}


def report(user_id: str, comment_id: int) -> None:
    _add("comment_reports", {"comment_id": comment_id, "reporter_id": user_id})


# -- admins ----------------------------------------------------------------------------------
def reported() -> list[dict[str, Any]]:
    """Reported comments, the most reported first, then the latest reported. Never who reported them."""
    rows = supabase.table("comment_reports").select("comment_id, created_at").order("created_at", desc=True).limit(1000).execute().data
    reports: dict[int, dict[str, Any]] = {}
    for r in rows:  # latest first
        entry = reports.setdefault(r["comment_id"], {"reports": 0, "last_reported_at": r["created_at"]})
        entry["reports"] += 1
    ids = sorted(reports, key=lambda i: reports[i]["reports"], reverse=True)[:MAX_REPORTED]
    found = supabase.table("match_comments").select("*").in_("id", ids).execute().data if ids else []
    by_id = {c["id"]: c for c in found}
    return [
        {**{k: by_id[i].get(k) for k in ("external_match_id", *_FIELDS)}, **reports[i]}
        for i in ids
        if i in by_id  # deleted between the two queries
    ]


def remove(comment_id: int) -> bool:
    """Delete anyone's comment, with its likes and reports. False if there is no such comment."""
    return bool(supabase.table("match_comments").delete().eq("id", comment_id).execute().data)


def clear_reports(comment_id: int) -> None:
    supabase.table("comment_reports").delete().eq("comment_id", comment_id).execute()
