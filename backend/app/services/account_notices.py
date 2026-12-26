"""Tells people what a moderator or an admin did to their account, comment, Community message or request for a room: a notification of the kind
`account`, which the app opens in a box (NoticeBox.jsx). There is no setting to turn it off.

Everything in a notifications row reaches that person's browser, so nothing here may say who did it.

Runs after the action was answered: a failure here is logged and changes nothing for the moderator.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services.football import FootballService
from app.services.like_notifications import teams_text

logger = logging.getLogger(__name__)

KIND = "account"
EXCERPT = 120
_LASTS = {1: "1 hour", 24: "24 hours", 168: "7 days"}


def _send(user_id: str, title: str, body: str, data: dict[str, Any] | None = None) -> None:
    row = {"user_id": user_id, "kind": KIND, "title": title, "body": body, "data": data or {}, "dedupe_key": f"{KIND}:{uuid4()}"}
    try:
        supabase.table("notifications").insert(row).execute()
    except Exception as exc:
        logger.warning("Account notice failed (%s): %s", title, exc, exc_info=True)


def _excerpt(comment: dict[str, Any], what: str) -> str:
    text = " ".join(comment["body"].split())
    short = text if len(text) <= EXCERPT else f"{text[:EXCERPT].rstrip()}…"
    return f"Your {what}: “{short}”"


def _what(comment: dict[str, Any]) -> str:
    return "reply" if comment["parent_id"] else "comment"


def role_changed(user_id: str, moderator: bool) -> None:
    if moderator:
        text = "You can now decide on reported comments and mute people, on the Moderation page. If the menu doesn’t show it yet, reload."
        _send(user_id, "You’re now a moderator", text)
    else:
        _send(user_id, "You’re no longer a moderator", "You can still comment, reply and like as before.")


def muted(comment: dict[str, Any], hours: int, until: str) -> None:
    """`until` is shown in the box, in the reader's own time zone."""
    text = f"A moderator has paused your commenting for {_LASTS[hours]}. Likes and reports still work."
    _send(comment["user_id"], "Your commenting is paused", f"{text}\n\n{_excerpt(comment, _what(comment))}", {"muted_until": until})


def muted_for_message(message: dict[str, Any], hours: int, until: str) -> None:
    text = f"A moderator has paused your commenting for {_LASTS[hours]}, also in Community. Reports still work."
    _send(message["user_id"], "Your commenting is paused", f"{text}\n\n{_excerpt(message, 'message')}", {"muted_until": until})


def mute_changed(user_id: str, hours: int, until: str) -> None:
    text = f"A moderator has changed how long your commenting is paused. It is now {_LASTS[hours]}, from the time of this notice."
    _send(user_id, "Your pause has changed", text, {"muted_until": until})


def unmuted(user_id: str) -> None:
    _send(user_id, "You can comment again", "A moderator has ended the pause on your commenting.")


def profile_hidden(user_id: str) -> None:
    text = "A moderator has hidden your name and photo from other people. They see a neutral name without a photo on your comments and on the leaderboard. Everything else works as before."
    _send(user_id, "Your profile is hidden", text)


def profile_shown(user_id: str) -> None:
    _send(user_id, "Your profile is visible again", "A moderator has shown your profile again. Other people see your name and photo as before.")


async def removed(svc: FootballService, comment: dict[str, Any]) -> None:
    what = _what(comment)
    try:
        teams = teams_text(await svc.match(comment["external_match_id"]))
    except Exception as exc:  # the notice still goes out, without the match
        logger.warning("Account notice: no match name: %s", exc)
        teams = ""
    text = f"A moderator removed your {what}{teams}.\n\n{_excerpt(comment, what)}"
    await run_in_threadpool(_send, comment["user_id"], f"Your {what} was removed", text)


def message_removed(message: dict[str, Any], room_name: str) -> None:
    text = f"A moderator removed your message in {room_name}.\n\n{_excerpt(message, 'message')}"
    _send(message["user_id"], "Your message was removed", text)


def room_request_decided(user_id: str, asked: str, room_name: str, room_id: int | None) -> None:
    """`room_id`: the new room, which the box links to; None if the request was declined. `asked`: the name as this person wrote it."""
    if room_id:
        text = f"You asked for a room for “{asked}”. The room “{room_name}” is open now. You aren’t in it yet: join it to write there."
        _send(user_id, "Your Community room is open", text, {"room_id": room_id})
    else:
        text = f"You asked for a room for “{asked}”. We won’t open one for now. If you wrote the name in another way, try the search in Community: the club may have a room already."
        _send(user_id, "About your Community request", text)
