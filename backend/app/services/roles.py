"""Making and removing moderators. A role lives in Supabase Auth's app_metadata, which users can't change.

Admins aren't made or removed here: see "Make an admin" in the README.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from typing import Any

from supabase_auth.errors import AuthApiError

from app.database import supabase
from app.services import moderation, profiles


class RoleError(ValueError):
    """The role can't be changed; the message is safe to show."""


class NotAnAdmin(Exception):
    """The person asking is no longer an admin."""


class NoSuchUser(Exception):
    """The account doesn't exist (any more)."""


def _account(user_id: str) -> dict[str, Any] | None:
    try:
        user = supabase.auth.admin.get_user_by_id(user_id).user
    except AuthApiError as exc:
        if exc.status == 404:
            return None
        raise
    return user.model_dump()


def set_moderator(admin_id: str, user_id: str, on: bool) -> str:
    """Make someone a moderator or an ordinary user again, and log it. Returns their role."""
    # Asked again: the signed-in identity may be up to a minute old.
    if not profiles.is_admin(_account(admin_id) or {}):
        raise NotAnAdmin()
    if user_id == admin_id:
        raise RoleError("You can't change your own role.")
    user = _account(user_id)
    if user is None:
        raise NoSuchUser()
    if profiles.is_admin(user):
        raise RoleError("This person is an admin. That role can't be changed here.")
    wanted = "moderator" if on else "user"
    if profiles.role(user) == wanted:
        return wanted
    if on and moderation.is_muted(user_id):
        raise RoleError("This person is muted. Wait until the mute ends, or end it first.")
    # Supabase merges app_metadata by key, and None deletes a key: nothing else in it changes.
    change = {"app_metadata": {"role": "moderator" if on else None}}
    moderation.logged(
        admin_id,
        "make_moderator" if on else "remove_moderator",
        {"target_user_id": user_id},
        lambda: supabase.auth.admin.update_user_by_id(user_id, change),
    )
    return wanted
