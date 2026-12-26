"""Match comments (supabase_match_comments.sql). Only this backend writes them.

The database hides a comment (`hidden_at`) at its third report, until its reports are cleared
(supabase_comment_moderation.sql). Then only its author and moderators see it.

A reply is a comment with a `parent_id` (supabase_comment_replies.sql), one level deep. The
database keeps `reply_count` and deletes a comment's replies with it. Its count includes hidden
replies; the answers here leave out those the user can't see (supabase_comment_privacy.sql).

The author's name, photo, favourite club and fan tag are stored with each comment, because a
Realtime event carries only that row. Of the club only its id (supabase_comment_club.sql): the
app looks up its name and crest in our team list, never in what a user saved. Column names are
the same here and in Realtime events, which carry only _FIELDS and `external_match_id`: never
whose comment it is, or that it is hidden.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Callable, Literal

from app.database import supabase
from app.services import moderation, profiles, roles
from app.services.paging import all_rows
from app.services.word_filter import is_blocked

MAX_BODY = 500
TOP = 2
MAX_REPORTED = 100
MAX_REPLIES = 200
Sort = Literal["newest", "liked"]
_FIELDS = ("id", "parent_id", "body", "author_name", "author_avatar", "author_club_id", "fan_team_id", "like_count", "reply_count", "created_at", "edited_at")


class CommentError(ValueError):
    """Invalid comment; the message is safe to show."""


class NoSuchComment(Exception):
    """The comment doesn't exist (any more)."""


class OwnComment(Exception):
    """Refused: a like on the user's own comment (by the database), or a moderator's decision about it."""


def tidy(text: str) -> str:
    """Without control characters and long gaps; empty if there is nothing visible in it."""
    text = text.replace("\r\n", "\n")
    text = "".join(c for c in text if c == "\n" or unicodedata.category(c) != "Cc")  # control characters; Postgres refuses NUL
    text = re.sub(r"\n{3,}", "\n\n", text.strip())
    return text if any(unicodedata.category(c)[0] not in "ZC" for c in text) else ""


def clean_body(text: str) -> str:
    """The comment as it is saved. Raises CommentError if it is empty, too long or has a blocked word."""
    text = tidy(text)
    if not text:
        raise CommentError("Write a comment first.")
    if len(text) > MAX_BODY:
        raise CommentError(f"Comments can be at most {MAX_BODY} characters.")
    if is_blocked(text):
        raise CommentError("Your comment has a word that isn’t allowed here. Please change it and try again.")
    return text


def _author(user_id: str, name: str | None, avatar: str | None) -> dict[str, Any]:
    """As others see them: a neutral name and no photo while a moderator hides their profile."""
    if profiles.is_hidden(user_id):
        name = avatar = None
    return {"author_name": profiles.shown_name(user_id, name), "author_avatar": avatar}


def shown_author(user: dict[str, Any]) -> dict[str, Any]:
    """The name and photo others see on the user's comments."""
    return _author(user["id"], profiles.metadata_name(user.get("user_metadata") or {}), profiles.avatar_url(user))


def display_name(user: dict[str, Any]) -> str:
    """The name on the user's comments, also while a moderator hides it from others."""
    return profiles.shown_name(user["id"], profiles.metadata_name(user.get("user_metadata") or {}))


def favourite(user: dict[str, Any], kind: Literal["club", "national_team"]) -> int | None:
    """The id of the user's favourite. From user_metadata, which users can set to anything: only a number that fits the column."""
    found: Any = user.get("user_metadata")
    for key in ("favorites", kind, "id"):
        found = found.get(key) if isinstance(found, dict) else None
    return found if type(found) is int and 0 < found < 2**63 else None


def _fan_team(user: dict[str, Any], match: dict[str, Any]) -> int | None:
    """The team in this match the user supports: their favourite, else the one followed first."""
    kind: Literal["club", "national_team"] = "national_team" if match.get("is_international") else "club"
    teams = [t["id"] for t in (match.get("home_team"), match.get("away_team")) if t and t.get("id")]
    chosen = favourite(user, kind)
    if chosen in teams:
        return chosen
    rows = (
        supabase.table("follows").select("entity_id").eq("user_id", user["id"]).eq("entity_type", kind)
        .in_("entity_id", teams).order("created_at").order("id").limit(1).execute().data
    )  # fmt: skip
    return rows[0]["entity_id"] if rows else None


def view(row: dict[str, Any], user_id: str, liked: bool = False) -> dict[str, Any]:
    return {**{k: row.get(k) for k in _FIELDS}, "is_mine": row["user_id"] == user_id, "liked_by_me": liked}


def link(row: dict[str, Any]) -> str:
    """Where the app shows a comment or reply."""
    anchor = f"comment-{row['parent_id']}-reply-{row['id']}" if row["parent_id"] else f"comment-{row['id']}"
    return f"/results/{row['external_match_id']}#{anchor}"


def _visible(query: Any, user_id: str, moderator: bool) -> Any:
    """Leaves out hidden comments, except the user's own. Moderators get all of them."""
    return query if moderator else query.or_(f"hidden_at.is.null,user_id.eq.{user_id}")


def _shown(rows: list[dict[str, Any]], user: dict[str, Any]) -> dict[int, dict[str, Any]]:
    """The rows as this user sees them, by id. Moderators also get `hidden_reports`: the number of
    reports on a hidden comment, else None. Others don't, nor do moderators for their own comments:
    an author isn't told their comment is hidden. And `author_mute`: see moderation.author_mutes, None if not muted.
    `replies_left_out`: how many replies this user can't see, so not in `reply_count`. Realtime sends the count with them."""
    user_id, moderator = user["id"], profiles.can_moderate(user)
    by_id = {r["id"]: r for r in rows}
    ids = list(by_id)
    if not ids:
        return {}
    likes = supabase.table("comment_likes").select("comment_id").eq("user_id", user_id).in_("comment_id", ids).execute().data
    liked = {r["comment_id"] for r in likes}
    views = {i: view(r, user_id, i in liked) for i, r in by_id.items()}
    if any(r.get("parent_id") is None for r in rows):
        found = [] if moderator else all_rows(lambda: supabase.table("match_comments").select("parent_id, user_id").in_("parent_id", ids).not_.is_("hidden_at", "null").order("id"))
        left_out = Counter(r["parent_id"] for r in found if r["user_id"] != user_id)
        for i, v in views.items():
            v["replies_left_out"] = left_out[i]
            v["reply_count"] = max(0, v["reply_count"] - left_out[i])
    if moderator:
        hidden = [i for i, r in by_id.items() if r["hidden_at"] and profiles.can_decide_on(user, r["user_id"])]
        found = all_rows(lambda: supabase.table("comment_reports").select("comment_id").in_("comment_id", hidden).order("comment_id").order("reporter_id")) if hidden else []
        counts = Counter(r["comment_id"] for r in found)
        muted = moderation.author_mutes()
        for i, v in views.items():
            v["hidden_reports"] = counts[i] if i in hidden else None
            v["author_mute"] = muted.get(by_id[i]["user_id"])
    return views


def listing(match_id: int, user: dict[str, Any], sort: Sort, limit: int) -> dict[str, Any]:
    """The match's top comments, the first `limit` in the chosen order, and how many there are.
    Without replies: those come from replies(). `can_moderate`: whether this user may remove them.
    `muted_until`: when they may post again, or None."""
    moderator = profiles.can_moderate(user)

    def fetch(by_likes: bool, n: int) -> Any:
        query = supabase.table("match_comments").select("*", count="exact").eq("external_match_id", match_id).is_("parent_id", "null")
        query = _visible(query, user["id"], moderator)
        if by_likes:
            query = query.order("like_count", desc=True)
        return query.order("id", desc=True).limit(n).execute()

    page = fetch(sort == "liked", limit)
    top = page.data[:TOP] if sort == "liked" else fetch(True, TOP).data
    shown = _shown([*top, *page.data], user)
    return {
        "top": [shown[r["id"]] for r in top],
        "comments": [shown[r["id"]] for r in page.data],
        "total": page.count or 0,
        "can_moderate": moderator,
        "muted_until": moderation.muted_until(user["id"]),
    }


def _find(comment_id: int, user_id: str, moderator: bool) -> dict[str, Any]:
    """A comment this user can see: a reply only if its parent can be seen too. Raises NoSuchComment."""
    rows = _visible(supabase.table("match_comments").select("*").eq("id", comment_id), user_id, moderator).limit(1).execute().data
    if not rows:
        raise NoSuchComment()
    if rows[0]["parent_id"]:
        _find(rows[0]["parent_id"], user_id, moderator)
    return rows[0]


def replies(comment_id: int, user: dict[str, Any]) -> dict[str, Any]:
    """The latest MAX_REPLIES replies to a comment, oldest first, and how many there are."""
    user_id, moderator = user["id"], profiles.can_moderate(user)
    _find(comment_id, user_id, moderator)
    query = supabase.table("match_comments").select("*", count="exact").eq("parent_id", comment_id)
    page = _visible(query, user_id, moderator).order("id", desc=True).limit(MAX_REPLIES).execute()
    shown = _shown(page.data, user)
    return {"replies": [shown[r["id"]] for r in reversed(page.data)], "total": page.count or 0}


def create(user: dict[str, Any], match: dict[str, Any], body: str, reply_to: int | None = None) -> dict[str, Any]:
    """`reply_to`: the comment or reply being answered. Raises NoSuchComment if the user can't see it on this match."""
    thread = {}
    if reply_to is not None:
        answered = _find(reply_to, user["id"], profiles.can_moderate(user))
        if answered["external_match_id"] != match["id"]:
            raise NoSuchComment()
        # One level: an answer to a reply goes under the same top-level comment.
        thread = {"parent_id": answered["parent_id"], "reply_to_id": reply_to} if answered["parent_id"] else {"parent_id": reply_to}
    row = {
        "external_match_id": match["id"],
        "user_id": user["id"],
        "body": body,
        "author_club_id": favourite(user, "club"),
        "fan_team_id": _fan_team(user, match),
        **shown_author(user),
        **thread,
    }
    try:
        return view(supabase.table("match_comments").insert(row).execute().data[0], user["id"])
    except Exception as exc:
        if thread and getattr(exc, "code", None) == "23503":  # foreign key: the comment was deleted meanwhile
            raise NoSuchComment() from exc
        raise


def edit(user: dict[str, Any], comment_id: int, body: str) -> dict[str, Any] | None:
    """The edited comment, or None if the user has no such comment."""
    changes = {"body": body, "edited_at": datetime.now(timezone.utc).isoformat()}
    rows = supabase.table("match_comments").update(changes).eq("id", comment_id).eq("user_id", user["id"]).execute().data
    return _shown(rows, user)[comment_id] if rows else None


def delete(user_id: str, comment_id: int) -> bool:
    """False if the user has no such comment."""
    return bool(supabase.table("match_comments").delete().eq("id", comment_id).eq("user_id", user_id).execute().data)


def update_author(user: dict[str, Any], profile: dict[str, Any]) -> None:
    """Show a changed name or photo, and the favourite club, on the user's earlier comments. `profile` is profiles.view()."""
    author = _author(user["id"], profiles.metadata_name(profile), profile["avatar_url"])
    supabase.table("match_comments").update({**author, "author_club_id": favourite(user, "club")}).eq("user_id", user["id"]).execute()


def refresh_author(user: dict[str, Any]) -> None:
    """Show the user's name and photo on all their comments as others may see them now. `user` is the account."""
    supabase.table("match_comments").update(shown_author(user)).eq("user_id", user["id"]).execute()


def update_photo(user_id: str, avatar: str | None) -> None:
    if profiles.is_hidden(user_id):
        avatar = None
    supabase.table("match_comments").update({"author_avatar": avatar}).eq("user_id", user_id).execute()


def authors_with_upload_links() -> set[str]:
    """Whose comments still show a photo by a link with their user id in it."""
    any_id = "-".join("_" * n for n in (8, 4, 4, 4, 12))  # LIKE: "_" is any one character
    rows = all_rows(lambda: supabase.table("match_comments").select("id, user_id").like("author_avatar", f"%/{profiles.AVATAR_BUCKET}/{any_id}/%").order("id"))
    return {r["user_id"] for r in rows}


def update_club(user_id: str) -> None:
    """Show the user's favourite club on their earlier comments, as their account has it now."""
    club = favourite(roles.account(user_id) or {}, "club")
    supabase.table("match_comments").update({"author_club_id": club}).eq("user_id", user_id).execute()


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


def set_like(user: dict[str, Any], comment_id: int, liked: bool) -> dict[str, Any]:
    """Like or unlike a comment. Returns its new like count (kept by a database trigger). Raises NoSuchComment if the user can't see it."""
    _find(comment_id, user["id"], profiles.can_moderate(user))
    if liked:
        _add("comment_likes", {"comment_id": comment_id, "user_id": user["id"]})
    else:
        supabase.table("comment_likes").delete().eq("comment_id", comment_id).eq("user_id", user["id"]).execute()
    rows = supabase.table("match_comments").select("like_count").eq("id", comment_id).limit(1).execute().data
    if not rows:
        raise NoSuchComment()
    return {"id": comment_id, "like_count": rows[0]["like_count"], "liked_by_me": liked}


def report(user: dict[str, Any], comment_id: int) -> None:
    """Raises NoSuchComment if the user can't see the comment."""
    _find(comment_id, user["id"], profiles.can_moderate(user))
    _add("comment_reports", {"comment_id": comment_id, "reporter_id": user["id"]})


# -- moderators ----------------------------------------------------------------------------------
def reported(user: dict[str, Any]) -> list[dict[str, Any]]:
    """The reported comments this moderator may decide on: see reported_in."""
    fields = ("external_match_id", *_FIELDS)
    return [{**{k: c.get(k) for k in fields}, **about} for c, about in reported_in(user, "match_comments", "comment_reports", "comment_id", "reporter_id")]


def reported_in(user: dict[str, Any], table: str, reports_table: str, key: str, reporter: str) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """The reported comments or Community messages this moderator may decide on: hidden ones first, then the latest reported.
    Each as stored, and what the panel shows with it. `author_mute`: see moderation.author_mutes, None if not muted.
    `author_public_id` is for hiding their profile, and `author_hidden` tells whether it is. Never who reported them."""
    rows = all_rows(lambda: supabase.table(reports_table).select(f"{key}, created_at").order("created_at", desc=True).order(key).order(reporter))
    reports: dict[int, dict[str, Any]] = {}
    for r in rows:  # latest first
        entry = reports.setdefault(r[key], {"reports": 0, "last_reported_at": r["created_at"]})
        entry["reports"] += 1
        entry["first_reported_at"] = r["created_at"]
    if not reports:
        return []
    hidden = supabase.table(table).select("*").not_.is_("hidden_at", "null").limit(MAX_REPORTED).execute().data
    by_id = {c["id"]: c for c in hidden}
    others = [i for i in reports if i not in by_id][: MAX_REPORTED - len(by_id)]
    if others:
        by_id |= {c["id"]: c for c in supabase.table(table).select("*").in_("id", others).execute().data}
    shown = sorted((i for i in reports if i in by_id and profiles.can_decide_on(user, by_id[i]["user_id"])), key=lambda i: by_id[i]["hidden_at"] is None)  # keeps the order within each group
    if not shown:
        return []
    muted, hidden_authors = moderation.author_mutes(), profiles.hidden_ids()
    public_ids = profiles.public_ids({by_id[i]["user_id"] for i in shown})

    def about(row: dict[str, Any]) -> dict[str, Any]:
        author = row["user_id"]
        return {
            "hidden": row["hidden_at"] is not None,
            "is_mine": author == user["id"],
            "author_mute": muted.get(author),
            "author_public_id": public_ids.get(author),
            "author_hidden": author in hidden_authors,
        }

    return [(by_id[i], {**about(by_id[i]), **reports[i]}) for i in shown]


def stored(comment_id: int) -> dict[str, Any]:
    """Any comment, as stored. Raises NoSuchComment."""
    rows = supabase.table("match_comments").select("*").eq("id", comment_id).limit(1).execute().data
    if not rows:
        raise NoSuchComment()
    return rows[0]


def log_columns(comment: dict[str, Any]) -> dict[str, Any]:
    """What the moderation log keeps of a comment."""
    return {
        "target_user_id": comment["user_id"],
        "comment_id": comment["id"],
        "external_match_id": comment["external_match_id"],
        "comment_text": comment["body"],
    }


def _moderate(user: dict[str, Any], verb: str, comment_id: int, act: Callable[[], Any]) -> dict[str, Any] | None:
    """Do it and log it. Returns the comment as it was; None if there is no such comment, or nothing to do. Raises OwnComment."""
    try:
        comment = stored(comment_id)
    except NoSuchComment:
        return None
    if not profiles.can_decide_on(user, comment["user_id"]):
        raise OwnComment()
    done = moderation.logged(user["id"], f"{verb}_{'reply' if comment['parent_id'] else 'comment'}", log_columns(comment), act)
    return comment if done else None


def remove(comment_id: int, user: dict[str, Any]) -> dict[str, Any] | None:
    """Delete anyone's comment, with its replies, likes and reports. Returns it as it was; None if there is no such comment."""
    return _moderate(user, "remove", comment_id, lambda: supabase.table("match_comments").delete().eq("id", comment_id).execute().data)


def clear_reports(comment_id: int, user: dict[str, Any]) -> None:
    """Also shows the comment again if it was hidden (a database trigger)."""
    _moderate(user, "keep", comment_id, lambda: supabase.table("comment_reports").delete().eq("comment_id", comment_id).execute().data)
