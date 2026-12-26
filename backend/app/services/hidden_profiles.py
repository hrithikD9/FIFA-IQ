"""Hiding someone's profile: other people see a neutral name and no photo for them until a moderator shows it again
(the hidden_profiles table, in supabase_fan_card.sql).

Whoever shows a name or photo to others asks profiles.is_hidden(): comments.py, which stores both with each
comment, the leaderboard, the fan card and like notifications.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from typing import Any

from app.database import supabase
from app.services import account_notices, comments, league, moderation, profiles, roles
from app.services.paging import all_rows


class HideError(ValueError):
    """This profile can't be hidden; the message is safe to show."""


class NoSuchProfile(Exception):
    """The account doesn't exist (any more)."""


def current() -> list[dict[str, Any]]:
    """The hidden profiles, the latest first."""
    return all_rows(lambda: supabase.table("hidden_profiles").select("*").order("created_at", desc=True).order("user_id"))


def set_hidden(moderator: dict[str, Any], public_id: str, hidden: bool) -> None:
    """Hide or show the profile with this public id, log it and tell the person. If it already was so, only their
    comments are written again: that is how to finish a change that failed halfway. Raises HideError and NoSuchProfile."""
    rows = supabase.table("profiles").select("id").eq("public_id", public_id).limit(1).execute().data
    user = roles.account(rows[0]["id"]) if rows else None
    if user is None:
        raise NoSuchProfile()
    if hidden and user["id"] == moderator["id"]:
        raise HideError("You can't hide your own profile.")
    if hidden and profiles.can_moderate(user):
        raise HideError("This person is an admin or a moderator, so their profile can't be hidden.")

    table = supabase.table("hidden_profiles")
    if hidden:
        change = table.upsert({"user_id": user["id"]}, on_conflict="user_id", ignore_duplicates=True)
    else:
        change = table.delete().eq("user_id", user["id"])
    action = "hide_profile" if hidden else "show_profile"
    if moderation.logged(moderator["id"], action, {"target_user_id": user["id"]}, lambda: change.execute().data):
        # Now, not after the answer: if the comments fail, trying again finds nothing new to tell.
        (account_notices.profile_hidden if hidden else account_notices.profile_shown)(user["id"])
    league.forget_names()
    comments.refresh_author(user)
