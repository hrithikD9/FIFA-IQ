"""Alerts about one match: goals, red cards, countdowns, kick-offs and results (supabase_live_alerts.sql).

The database finds out who gets one, writes the notifications, and never the same one twice. The live watcher and the notifier send
through here, and red cards (live_events.py), whose kind is "goal". All but kick-offs and results can be switched off for everyone on /admin.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from typing import Any

from postgrest.exceptions import APIError

from app.database import supabase
from app.services import moderation, profiles, roles
from app.services.table_guard import MISSING_TABLE_CODES

SQL_FILE = "backend/supabase_live_alerts.sql"
SWITCH = "live_alerts"  # in notifier_state; no row: on
GOAL, COUNTDOWN = "goal", "countdown"
_MISSING = MISSING_TABLE_CODES | {"PGRST202", "42883"}  # a function that isn't there


class NotReady(Exception):
    """supabase_live_alerts.sql hasn't been run."""


def is_missing(exc: Exception) -> bool:
    return getattr(exc, "code", None) in _MISSING


def _rpc(name: str, params: dict[str, Any]) -> Any:
    try:
        return supabase.rpc(name, params).execute().data
    except APIError as exc:
        if is_missing(exc):
            raise NotReady() from exc
        raise


def alert(match: dict[str, Any], kind: str, key: str, title: str, body: str, data: dict[str, Any] | None = None, image: str | None = None) -> dict[str, Any]:
    """For `send`. `match`: a normalized one with both teams. Without an `image` people see the logo of their own team."""
    home, away = match["home_team"], match["away_team"]
    return {
        "kind": kind, "key": key, "title": title, "body": body, "link": f"/results/{match['id']}", "image": image, "data": data or {},
        "match_id": match["id"], "home": home["id"], "away": away["id"], "home_image": home.get("crest"), "away_image": away.get("crest"),
        "international": bool(match.get("is_international")),
    }  # fmt: skip


def send(alerts: list[dict[str, Any]]) -> dict[str, int]:
    """How many notifications were written now, by key. Those that people have already aren't counted. Raises NotReady."""
    return {row["key"]: row["sent"] for row in _rpc("match_alerts_send", {"alerts": alerts})}


def over(match_ids: list[int]) -> None:
    """After the results were sent: the bell keeps only those, and nobody waits for these matches any more. Raises NotReady."""
    _rpc("match_alerts_over", {"match_ids": match_ids})


def is_on() -> bool:
    rows = supabase.table("notifier_state").select("value").eq("key", SWITCH).limit(1).execute().data
    return not rows or rows[0]["value"] is not False


def switch(admin_id: str, on: bool) -> None:
    """Goals, red cards and countdowns on or off for everyone, and log it. The watcher looks at it every minute."""
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    if is_on() != on:
        change = supabase.table("notifier_state").upsert({"key": SWITCH, "value": on}, on_conflict="key")
        moderation.logged(admin_id, f"live_alerts_{'on' if on else 'off'}", {}, lambda: change.execute().data)
