"""Who gets the weekly email, its switch, and what was sent (supabase_weekly_email.sql). Making and sending it: weekly_email.py.

The database decides who is next and gives out each email only once. An address or a token is only in the answer of `claim`, and never in a log.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from postgrest.exceptions import APIError

from app.database import supabase
from app.services import match_alerts, moderation, profiles, roles

SQL_FILE = "backend/supabase_weekly_email.sql"
SWITCH = "weekly_email"  # in notifier_state: {on, since}; no row: off
PROBLEM = "weekly_email_problem"  # {at, text, until}: nothing is sent before `until`
OFF, WEEKLY, MONTHLY, TEST = "off", "weekly", "monthly", "test"


class NotReady(Exception):
    """supabase_weekly_email.sql hasn't been run."""


def _ask(query: Any) -> Any:
    try:
        return query.execute().data
    except APIError as exc:
        if match_alerts.is_missing(exc):
            raise NotReady() from exc
        raise


def _rpc(name: str, params: dict[str, Any]) -> Any:
    return _ask(supabase.rpc(name, params))


# -- choosing -----------------------------------------------------------------------------------------------------
def choice(user_id: str) -> dict[str, Any] | None:
    """{frequency, time_zone}. None: they were never asked."""
    rows = _ask(supabase.table("email_choices").select("frequency, time_zone").eq("user_id", user_id).limit(1))
    return {name: rows[0][name] for name in ("frequency", "time_zone")} if rows else None


def choose(user_id: str, frequency: str, place: str, zone: str) -> str:
    """Returns the frequency they have now. A "no" to a question doesn't stop what they have switched on meanwhile."""
    return _rpc("email_choose", {"person": user_id, "choice": frequency, "place": place, "zone": zone})


def by_link(token: str, what: str) -> str | None:
    """`what`: off, monthly or back. None: nobody has this token."""
    return _rpc("email_link", {"code": token, "choice": what})


# -- sending --------------------------------------------------------------------------------------------------------
def due(most: int, not_clubs: list[int]) -> list[dict[str, Any]]:
    """Who is next: {user_id, frequency, time_zone, monday, club_id, league}."""
    return _rpc("email_due", {"most": most, "not_clubs": not_clubs})


def claim(user_id: str, monday: str | None, kind: str, club: int, picture: str | None, place: int | None) -> dict[str, Any]:
    """{answer, id, address, token}. It may only be sent if the answer is "ok"."""
    return _rpc("email_claim", {"person": user_id, "monday": monday, "sort": kind, "club": club, "art": picture, "rank": place})[0]


def report(claim_id: int, result: str) -> None:
    """ "sent", "failed", "unknown" or "refused": then it is still their turn."""
    _rpc("email_report", {"claim": claim_id, "result": result})


def nothing_to_say(reader: dict[str, Any]) -> None:
    row = {"user_id": reader["user_id"], "period": reader["monday"], "kind": reader["frequency"], "state": "no_news", "club_id": reader["club_id"]}
    _ask(supabase.table("email_sends").upsert(row, on_conflict="user_id,period", ignore_duplicates=True))


def last_of_club(club_id: int, kind: str, monday: str) -> dict[str, Any] | None:
    """{period, picture, place} of the last email about this club before this Monday."""
    query = supabase.table("email_sends").select("period, picture, place").eq("club_id", club_id).eq("kind", kind).in_("state", ["sent", "unknown"])
    rows = _ask(query.lt("period", monday).order("period", desc=True).limit(1))
    return rows[0] if rows else None


# -- /admin ----------------------------------------------------------------------------------------------------------
def state() -> dict[str, Any]:
    """{on, problem: {at, text, until} or None}"""
    rows = {r["key"]: r["value"] for r in supabase.table("notifier_state").select("key, value").in_("key", [SWITCH, PROBLEM]).execute().data or []}
    return {"on": (rows.get(SWITCH) or {}).get("on") is True, "problem": rows.get(PROBLEM) or None}


def numbers() -> dict[str, Any]:
    return _rpc("email_numbers", {})


def switch(admin_id: str, on: bool) -> None:
    """On or off for everyone, and log it. Raises NotReady if it can't be switched on yet."""
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    if on:
        numbers()  # is the SQL there?
    if state()["on"] != on:
        value = {"on": on, "since": datetime.now(timezone.utc).isoformat()}
        change = supabase.table("notifier_state").upsert({"key": SWITCH, "value": value}, on_conflict="key")
        moderation.logged(admin_id, f"weekly_email_{'on' if on else 'off'}", {}, lambda: change.execute().data)


def stop(text: str, seconds: int) -> None:
    """Send nothing for so long, and say why in /admin."""
    now = datetime.now(timezone.utc)
    value = {"at": now.isoformat(), "text": text, "until": (now + timedelta(seconds=seconds)).isoformat()}
    supabase.table("notifier_state").upsert({"key": PROBLEM, "value": value}, on_conflict="key").execute()


def go_on() -> None:
    supabase.table("notifier_state").delete().eq("key", PROBLEM).execute()
