"""Fan cards: what one user may see of another (supabase_fan_card.sql).

Every card is public to signed-in users. It is opened from a comment or a chat message, by its id, or from the
leaderboard, by the person's public id. It has no user id, and a public id only for moderators, to hide the profile.

The database finds the person and counts; this decides what is shown:

    a card                                         everything
    off the leaderboard, or under another name     no league numbers: they would tell which row is theirs
    a profile hidden by a moderator                a neutral name and the club, nothing else; its owner still sees all

A public id opens a card only while the leaderboard gives it out (profiles.leaderboard_identity).

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from app.database import supabase
from app.services import comments, league, profiles


class NoSuchFan(Exception):
    """No such person or comment, or not for this user to see. Which one is never said."""


def _photo(user: dict[str, Any]) -> str | None:
    """Without the link of an upload that hasn't been copied yet: that one has the user id in it (photos.py)."""
    link = profiles.avatar_url(user)
    return None if link and user["id"] in link else link


def _league(user_id: str, versus_ai: dict[str, int], now: datetime) -> dict[str, Any] | None:
    """This season, as on the leaderboard. None if they made no picks. `rank` is None below ten graded picks.
    `beat_ai`: the matches where they and the model both have a graded pick, and in how many they got more points."""
    entry = league.standing(user_id, now)
    if entry is None:
        return None
    return {
        **{k: entry[k] for k in ("rank", "points", "graded", "correct")},
        "accuracy": round(entry["correct"] / entry["graded"], 3) if entry["graded"] else None,
        "beat_ai": {"times": versus_ai["beaten"], "matches": versus_ai["matches"]},
    }


def _comment(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return {**{k: row[k] for k in ("body", "like_count", "created_at")}, "match_id": row["external_match_id"], "link": comments.link(row)}


def card(
    viewer: dict[str, Any], now: datetime, public_id: str | None = None, comment_id: int | None = None, author_id: str | None = None
) -> dict[str, Any]:
    """The card of the person with this public id, or of this comment's author, as `viewer` may see it. Raises NoSuchFan.
    `author_id`: the user id of a chat message's author. They get the same card as from a comment."""
    params = {
        "viewer": viewer["id"],
        "season_start": league.season_start(now).isoformat(),
        "fan": profiles.public_ids({author_id}).get(author_id) if author_id else public_id,
        "from_comment": comment_id,
        "moderator": profiles.can_moderate(viewer),
    }
    found = supabase.rpc("fan_card", params).execute().data
    if not found:
        raise NoSuchFan()
    user = {"id": found["user_id"], "user_metadata": found["user_metadata"], "app_metadata": found["app_metadata"]}
    row = found["profile"] or {}
    is_you = user["id"] == viewer["id"]
    if public_id is not None and not is_you and profiles.leaderboard_identity(user, row)["public_id"] is None:
        raise NoSuchFan()  # an id kept from before they left the leaderboard or took another name
    role = profiles.role(user)
    shown = {
        "is_you": is_you,
        "name": comments.display_name(user),
        "avatar_url": _photo(user),
        "club_id": comments.favourite(user, "club"),
    }
    if profiles.can_moderate(viewer) and role == "user":
        fan_id = row.get("public_id") or profiles.public_ids({user["id"]}).get(user["id"])
        shown["moderation"] = {"public_id": fan_id, "hidden": found["hidden"]}
    if found["hidden"] and not is_you:  # you aren't told on your card that you are hidden
        # By a public id the name of their leaderboard row: the one on their comments would tell whose row it is.
        neutral = profiles.shown_name(user["id"], None) if public_id is None else profiles.ANONYMOUS
        return {**shown, "name": neutral, "avatar_url": None}
    in_league = row.get("show_on_leaderboard") is True and not profiles.has_other_leaderboard_name(user, row)
    return {
        **shown,
        "national_team_id": comments.favourite(user, "national_team"),
        "member_since": found["created_at"][:7],
        "badge": None if role == "user" else role,
        "league": _league(user["id"], found["versus_ai"], now) if in_league else None,
        "comments": {
            "total": found["comments"],
            "likes": found["likes"],
            "top": _comment(found["top"]),
            "latest": [_comment(c) for c in found["latest"]],
        },
    }
