"""Profile details, profile photos and account deletion.

The display name and custom photo live in Supabase Auth's user_metadata (shown
across the app); bio and the public leaderboard settings live in
public.profiles (supabase_profiles.sql), which only this backend writes.
user_metadata can also be changed by the user directly, so the link of an upload
is checked every time it is used (``uploaded_photo``), not only when saved.
Other people see a copy of it, whose link doesn't name the user: photos.py.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlsplit

from app.database import supabase
from app.services.paging import all_rows, chunks
from app.services.table_guard import MISSING_TABLE_CODES
from app.services.word_filter import is_blocked

logger = logging.getLogger(__name__)

AVATAR_BUCKET = "avatars"
SHOWN_FOLDER = "shown/"  # in that bucket; only this backend can write there
ANONYMOUS = "Anonymous fan"
FULL_NAME_LIMITS = (2, 60)
LEADERBOARD_NAME_LIMITS = (2, 30)
BIO_MAX = 160
PROFILE_COLUMNS = "id, full_name, bio, leaderboard_name, show_on_leaderboard, public_id"
# Rows that belong to a user, removed when they delete their account (before the
# auth user, so nothing is left behind if a step fails). feedback references
# profiles, so it goes first.
USER_TABLES = (
    ("feedback", "user_id"),
    ("predictions", "user_id"),
    ("follows", "user_id"),
    ("follow_seeds", "user_id"),
    ("notifications", "user_id"),
    ("notification_prefs", "user_id"),
    ("match_watches", "user_id"),
    ("push_devices", "user_id"),
    ("push_queue", "user_id"),
    ("push_talks", "user_id"),
    ("league_picks", "user_id"),
    ("comment_likes", "user_id"),
    ("comment_reports", "reporter_id"),
    ("match_comments", "user_id"),
    ("chat_reactions", "user_id"),
    ("chat_reports", "user_id"),
    ("chat_invites", "user_id"),
    ("chat_requests", "user_id"),
    ("chat_reads", "user_id"),
    ("chat_alerts", "user_id"),
    ("chat_mentions", "user_id"),
    ("profiles", "id"),
)


def is_admin(user: dict[str, Any]) -> bool:
    """Only from app_metadata, which users can't change. The only place that decides it."""
    app_meta = user.get("app_metadata")
    return isinstance(app_meta, dict) and bool(app_meta.get("is_admin") or app_meta.get("role") == "admin")


def role(user: dict[str, Any]) -> Literal["admin", "moderator", "user"]:
    if is_admin(user):
        return "admin"
    return "moderator" if (user.get("app_metadata") or {}).get("role") == "moderator" else "user"


def can_moderate(user: dict[str, Any]) -> bool:
    """Who may handle reported comments and see hidden ones. The only place that decides it."""
    return role(user) != "user"


def can_decide_on(user: dict[str, Any], author_id: str) -> bool:
    """Whether they may handle this author's comments: moderators can't decide on their own, admins can."""
    return can_moderate(user) and (is_admin(user) or author_id != user["id"])


# -- photos ------------------------------------------------------------------------------
def avatar_prefix(user_id: str) -> str:
    """Public link prefix of a user's own avatar folder in this project's storage."""
    return photo_link(f"{user_id}/")


def photo_link(file: str) -> str:
    base = str(getattr(supabase, "supabase_url", "") or "").rstrip("/")
    return f"{base}/storage/v1/object/public/{AVATAR_BUCKET}/{file}"


def shown_photo(user: dict[str, Any]) -> dict[str, Any]:
    """The copy of the user's photo that is shown (see photos.py), or {}. From app_metadata, which users can't change."""
    return (user.get("app_metadata") or {}).get("photo") or {}


def custom_avatar(user: dict[str, Any]) -> str | None:
    """The user's own photo: the copy without their id in the link, or the upload itself until it is copied."""
    photo = shown_photo(user)
    return photo_link(photo["file"]) if photo else uploaded_photo(user)


def uploaded_photo(user: dict[str, Any]) -> str | None:
    """The photo as the user uploaded it, only if the link points into their own avatar folder."""
    url = (user.get("user_metadata") or {}).get("custom_avatar_url")
    if not isinstance(url, str) or not user.get("id"):
        return None
    prefix = avatar_prefix(str(user["id"]))
    rest = url[len(prefix) :]
    if not url.startswith(prefix) or not rest or ".." in rest or "/" in rest.split("?")[0] or any(c in url for c in "\"'<> \\"):
        return None
    return url


def google_avatar(user: dict[str, Any]) -> str | None:
    """The photo Google sign-in put in user_metadata: only for accounts signed in with
    Google (app_metadata, which users can't change) and only from *.googleusercontent.com.
    Any other link a user typed into their metadata is ignored."""
    app_meta = user.get("app_metadata") or {}
    providers = {app_meta.get("provider"), *(app_meta.get("providers") or [])}
    meta = user.get("user_metadata") or {}
    url = meta.get("avatar_url") or meta.get("picture")
    if "google" not in providers or not isinstance(url, str):
        return None
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    host = parts.hostname or ""
    if parts.scheme != "https" or parts.username or parts.password or not host.endswith(".googleusercontent.com"):
        return None
    return url


def avatar_url(user: dict[str, Any]) -> str | None:
    """Photo to show: the custom upload, then Google's, else None (initials)."""
    return custom_avatar(user) or google_avatar(user)


# -- validation ----------------------------------------------------------------------------
class ProfileError(ValueError):
    """Invalid profile input; the message is safe to show."""


def clean_text(value: str | None, limits: tuple[int, int], label: str) -> str | None:
    """Trimmed text within limits; empty means 'not set' (None)."""
    if value is None:
        return None
    text = " ".join(value.split())
    if not text:
        return None
    low, high = limits
    if not low <= len(text) <= high:
        raise ProfileError(f"{label} must be {low}–{high} characters.")
    return text


def clean_bio(value: str | None) -> str | None:
    if value is None:
        return None
    text = value.strip()
    if len(text) > BIO_MAX:
        raise ProfileError(f"Bio must be at most {BIO_MAX} characters.")
    return text or None


# -- the profiles row ----------------------------------------------------------------------
def get_or_create(user: dict[str, Any]) -> dict[str, Any]:
    uid = user["id"]
    rows = supabase.table("profiles").select(PROFILE_COLUMNS).eq("id", uid).limit(1).execute().data or []
    if rows:
        return rows[0]
    row = {"id": uid, "full_name": (user.get("user_metadata") or {}).get("full_name")}
    supabase.table("profiles").upsert(row, on_conflict="id", ignore_duplicates=True).execute()
    rows = supabase.table("profiles").select(PROFILE_COLUMNS).eq("id", uid).limit(1).execute().data or []
    return rows[0] if rows else {**row, "bio": None, "leaderboard_name": None, "show_on_leaderboard": True}


def view(user: dict[str, Any], row: dict[str, Any]) -> dict[str, Any]:
    """`leaderboard_shown_as`: the name other players see while the user is on the leaderboard.
    `leaderboard_fallback`: the one they would see without a leaderboard name.
    `public_id`: for GET /fans/{public_id}."""
    meta = user.get("user_metadata") or {}
    own_name = metadata_name(meta)
    return {
        "full_name": meta.get("full_name") or row.get("full_name"),
        "bio": row.get("bio"),
        "leaderboard_name": row.get("leaderboard_name"),
        "leaderboard_shown_as": shown_name(user["id"], row.get("leaderboard_name") or own_name),
        "leaderboard_fallback": shown_name(user["id"], own_name),
        "show_on_leaderboard": row.get("show_on_leaderboard") is not False,
        "public_id": row.get("public_id"),
        "custom_avatar_url": custom_avatar(user),
        "avatar_url": avatar_url(user),
    }


def update(user: dict[str, Any], changes: dict[str, Any]) -> dict[str, Any]:
    """Apply validated changes; returns the new profile view. Raises ProfileError."""
    uid = user["id"]
    row = get_or_create(user)
    metadata: dict[str, Any] = {}
    columns: dict[str, Any] = {}
    if "full_name" in changes:
        name = clean_text(changes["full_name"], FULL_NAME_LIMITS, "Display name")
        if name is None:
            raise ProfileError("Enter your name.")
        metadata["full_name"] = columns["full_name"] = name
    if "bio" in changes:
        columns["bio"] = clean_bio(changes["bio"])
    if "leaderboard_name" in changes:
        name = clean_text(changes["leaderboard_name"], LEADERBOARD_NAME_LIMITS, "Leaderboard name")
        if name is not None and is_refused(name):
            raise ProfileError("That leaderboard name isn't allowed. Please choose another.")
        columns["leaderboard_name"] = name
    if "show_on_leaderboard" in changes:
        columns["show_on_leaderboard"] = bool(changes["show_on_leaderboard"])
    if "custom_avatar_url" in changes:
        url = changes["custom_avatar_url"]
        if url is not None and uploaded_photo({"id": uid, "user_metadata": {"custom_avatar_url": url}}) is None:
            raise ProfileError("That photo link isn't in your own photo folder.")
        from app.services import photos

        # Before the rest, so that nothing is saved if this fails. None removes the photo and its files.
        saved = photos.remove_photo(uid) if url is None else photos.set_photo(uid, url)
        user = {**user, **{key: saved.get(key) for key in ("user_metadata", "app_metadata")}}

    if columns:
        supabase.table("profiles").update({**columns, "updated_at": datetime.now(timezone.utc).isoformat()}).eq("id", uid).execute()
        row = {**row, **columns}
    if metadata:  # GoTrue merges user_metadata keys; None deletes a key
        supabase.auth.admin.update_user_by_id(uid, {"user_metadata": metadata})
    meta = {k: v for k, v in {**(user.get("user_metadata") or {}), **metadata}.items() if v is not None}
    return view({**user, "user_metadata": meta}, row)


# -- hidden by a moderator (hidden_profiles.py) ---------------------------------------------
def is_hidden(user_id: str) -> bool:
    """Whether a moderator has hidden this person's name and photo from others."""
    return bool(supabase.table("hidden_profiles").select("user_id").eq("user_id", user_id).limit(1).execute().data)


def hidden_ids() -> set[str]:
    return {r["user_id"] for r in all_rows(lambda: supabase.table("hidden_profiles").select("user_id").order("user_id"))}


def public_ids(user_ids: set[str]) -> dict[str, str]:
    """Each person's public id. Someone who hasn't opened their settings or the league yet has no row: they get one here."""
    found: list[dict[str, Any]] = []
    for ids in chunks(sorted(user_ids)):
        found += supabase.table("profiles").select("id, public_id").in_("id", ids).execute().data
    missing = user_ids - {r["id"] for r in found}
    if missing:
        rows = [{"id": i} for i in sorted(missing)]
        found += supabase.table("profiles").upsert(rows, on_conflict="id", ignore_duplicates=True).execute().data
    return {r["id"]: r["public_id"] for r in found}


# -- leaderboard --------------------------------------------------------------------------
def has_other_leaderboard_name(user: dict[str, Any], row: dict[str, Any]) -> bool:
    """Whether they play under a name that isn't their own. Then nothing may link that row to their profile."""
    name = row.get("leaderboard_name")
    return bool(name) and name != metadata_name(user.get("user_metadata") or {})


def leaderboard_identity(user: dict[str, Any], row: dict[str, Any] | None, hidden: bool = False) -> dict[str, Any]:
    """Name and photo other players see; anonymous with no photo if they don't want to be shown, or if it isn't known
    whether they do (no `row`). A name that can't be shown is None ("Fan ab12"), by the rules for comment names.
    `public_id`, which opens their card, only with a name: it would tell who an anonymous row is. Neither photo nor
    `public_id` with another name than their own: both would tell whose it is.
    `hidden` by a moderator: anonymous too. The "Fan ab12" of their comments would tell whose leaderboard name it was."""
    row = row or {}
    if hidden or row.get("show_on_leaderboard") is not True:
        return {"name": ANONYMOUS, "avatar_url": None, "public_id": None}
    meta = user.get("user_metadata") or {}
    name = row.get("leaderboard_name") or metadata_name(meta)
    if name is not None and is_refused(name):
        name = None
    if has_other_leaderboard_name(user, row):
        return {"name": name, "avatar_url": None, "public_id": None}
    return {"name": name, "avatar_url": avatar_url(user), "public_id": row.get("public_id") if name else None}


def metadata_name(meta: dict[str, Any]) -> str | None:
    """The sign-up name, checked like the profile form's (users can set user_metadata directly,
    without the backend): trimmed and 2–60 characters, else None."""
    value = meta.get("full_name") or meta.get("fullName") or meta.get("name")
    if not isinstance(value, str):
        return None
    try:
        return clean_text(value, FULL_NAME_LIMITS, "Display name")
    except ProfileError:
        return None


_RESERVED_NAMES = {"fifaiq", "fifaiqmodel"}  # the app and the league's model player


def impersonates_model(name: str) -> bool:
    """True for "FIFA-IQ model", "fifa iq MODEL 🤖" and the like: case, spaces, punctuation and symbols ignored."""
    return "".join(c for c in name.casefold() if c.isalnum()) in _RESERVED_NAMES


def is_refused(name: str) -> bool:
    """A name other people must not see: the app's own, or one with a blocked word."""
    return impersonates_model(name) or is_blocked(name)


def shown_name(user_id: str, name: str | None) -> str:
    """The name other people see: a neutral one if there is none or it is refused; never the email."""
    return f"Fan {user_id[:4]}" if name is None or is_refused(name) else name


def profiles_by_id() -> dict[str, dict[str, Any]]:
    try:
        rows = all_rows(lambda: supabase.table("profiles").select(PROFILE_COLUMNS).order("id"))
    except Exception as exc:
        if getattr(exc, "code", None) in MISSING_TABLE_CODES:
            return {}  # supabase_profiles.sql not run yet: everyone is anonymous
        raise
    return {r["id"]: r for r in rows}


# -- account deletion ------------------------------------------------------------------------
def delete_account(user: dict[str, Any]) -> None:
    """Remove the user's own rows, photos and finally their login. Admins are refused upstream."""
    from app.services import community, photos, roles

    uid = user["id"]
    community.delete_person(uid)
    for table, column in (*USER_TABLES, ("notifier_state", "key")):
        try:
            rows = supabase.table(table).delete()
            # notifier_state remembers whose likes were announced: see like_notifications.py.
            (rows.like(column, f"like:%:{uid}") if table == "notifier_state" else rows.eq(column, uid)).execute()
        except Exception as exc:
            if getattr(exc, "code", None) in MISSING_TABLE_CODES:
                continue  # an optional table this project doesn't have
            raise
    with photos.lock:  # the hourly run can't add a copy in between
        photos.remove_files(roles.account(uid) or user)
        supabase.auth.admin.delete_user(uid)
