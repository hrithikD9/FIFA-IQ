"""Fan cards: what one user may see of another (supabase_fan_card.sql).

A card is opened from a comment, by the comment's id, or from the leaderboard, by the person's public id.
It never says whose id is whose: no user id, and no public id either. A public id on a card opened from a
comment would let anyone collect all comments by someone whose card is private.

The database finds the person and counts; this decides what is shown:

    your own card    everything
    a public card    the same
    a private card   photo, name and club. Private is the default: only card_public = true opens a card
    a hidden one     looks private, with a neutral name and no photo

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


def card(viewer: dict[str, Any], now: datetime, public_id: str | None = None, comment_id: int | None = None) -> dict[str, Any]:
    """The card of the person with this public id, or of this comment's author, as `viewer` may see it. Raises NoSuchFan."""
    params = {
        "viewer": viewer["id"],
        "season_start": league.season_start(now).isoformat(),
        "fan": public_id,
        "from_comment": comment_id,
        "moderator": profiles.can_moderate(viewer),
    }
    found = supabase.rpc("fan_card", params).execute().data
    if not found:
        raise NoSuchFan()
    user = {"id": found["user_id"], "user_metadata": found["user_metadata"], "app_metadata": found["app_metadata"]}
    row = found["profile"] or {}
    is_you = user["id"] == viewer["id"]
    private = found["hidden"] or row.get("card_public") is not True
    on_board = profiles.leaderboard_identity(user, row)
    shown = {
        "is_you": is_you,
        "private": row.get("card_public") is not True if is_you else private,  # you aren't told that you are hidden
        "name": comments.display_name(user),
        "avatar_url": _photo(user),
        "club_id": comments.favourite(user, "club"),
    }
    if private and not is_you:
        if public_id is not None:
            if on_board["public_id"] is None:  # an id kept from before they left the leaderboard
                raise NoSuchFan()
            shown["name"] = on_board["name"]  # the name it was opened by, not the one on their comments
        if found["hidden"]:
            # By a public id the name of their leaderboard row: the one on their comments would tell whose row it is.
            neutral = profiles.shown_name(user["id"], None) if public_id is None else profiles.ANONYMOUS
            shown |= {"name": neutral, "avatar_url": None}
        return shown
    role = profiles.role(user)
    return {
        **shown,
        "national_team_id": comments.favourite(user, "national_team"),
        "member_since": found["created_at"][:7],
        "badge": None if role == "user" else role,
        "league": _league(user["id"], found["versus_ai"], now) if row.get("show_on_leaderboard") is True else None,
        "comments": {
            "total": found["comments"],
            "likes": found["likes"],
            "top": _comment(found["top"]),
            "latest": [_comment(c) for c in found["latest"]],
        },
    }
