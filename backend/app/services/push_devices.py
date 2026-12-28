"""The devices where people have turned notifications on, and the settings of /admin for them (supabase_push.sql). Sending: push_sender.py.

A device's address is a secret, so it is never in an answer or a log.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

from typing import Any

from postgrest.exceptions import APIError

from app.database import supabase
from app.services import match_alerts, moderation, profiles, roles, web_push

SQL_FILE = "backend/supabase_push.sql"
SETTINGS = "push"  # in notifier_state: {on, ask, people, minutes, per_day, gap}; what isn't there has the value from here
LIMITS = {"people": (15, 3, 100), "minutes": (30, 5, 120), "per_day": (7, 1, 20), "gap": (60, 15, 720)}  # usual, least, most: as in the SQL
SWITCHES = {"on": "push", "ask": "push_ask"}  # and their names in the moderation log. `ask`: the page asks people to turn notifications on
SYSTEMS = ("Windows", "Mac", "Linux", "ChromeOS", "Android", "iPhone", "iPad")
BROWSERS = ("Chrome", "Edge", "Firefox", "Safari", "Brave", "Opera", "Samsung Internet")
UNKNOWN = "Another browser"


class NotReady(Exception):
    """supabase_push.sql hasn't been run."""


def _ask(query: Any) -> Any:
    try:
        return query.execute().data
    except APIError as exc:
        if match_alerts.is_missing(exc):
            raise NotReady() from exc
        raise


def rpc(name: str, params: dict[str, Any]) -> Any:
    return _ask(supabase.rpc(name, params))


# -- a person's devices ------------------------------------------------------------------------------------------
def kind_of(device: str) -> str:
    """The browser says what it is. Only these words are saved, so that nothing else can be put into the list."""
    browser, _, system = device.partition(" on ")
    return device if browser in BROWSERS and system in SYSTEMS else UNKNOWN


def mine(user_id: str) -> list[dict[str, Any]]:
    """The latest first."""
    shown = ("id", "device", "created_at", "last_ok_at")
    rows = _ask(supabase.table("push_devices").select(", ".join(shown)).eq("user_id", user_id).order("id", desc=True))
    return [{name: row[name] for name in shown} for row in rows]


def add(user_id: str, address: str, p256dh: str, auth: str, device: str) -> int:
    """Returns its id. It is off for whoever had it before. Raises BadDevice."""
    web_push.service(address)
    web_push.check_keys(p256dh, auth)
    return rpc("push_device_add", {"viewer": user_id, "address": address, "key": p256dh, "secret": auth, "kind": kind_of(device)})


def one(user_id: str, device_id: int) -> dict[str, Any] | None:
    rows = _ask(supabase.table("push_devices").select("id, endpoint, p256dh, auth").eq("user_id", user_id).eq("id", device_id).limit(1))
    return rows[0] if rows else None


def remove(user_id: str, device_id: int | None = None, address: str | None = None) -> bool:
    """One of their devices, by its id or address, or all of them. Returns whether there was one."""
    query = supabase.table("push_devices").delete().eq("user_id", user_id)
    if device_id is not None:
        query = query.eq("id", device_id)
    if address is not None:
        query = query.eq("endpoint", address)
    return bool(_ask(query))


# -- /admin --------------------------------------------------------------------------------------------------------
def settings() -> dict[str, Any]:
    rows = supabase.table("notifier_state").select("value").eq("key", SETTINGS).limit(1).execute().data
    saved = rows[0]["value"] if rows and isinstance(rows[0]["value"], dict) else {}
    return {**{name: saved.get(name) is not False for name in SWITCHES}, **{name: saved.get(name, usual) for name, (usual, _, _) in LIMITS.items()}}


def numbers() -> dict[str, Any]:
    return rpc("push_numbers", {})[0]


def _words(s: dict[str, Any]) -> str:
    return f"{s['people']} people within {s['minutes']} minutes, at most {s['per_day']} a day, {s['gap']} minutes between two"


def change(admin_id: str, new: dict[str, Any]) -> dict[str, Any]:
    """Save some of the settings, and log it: each switch and the four numbers on their own."""
    if not profiles.is_admin(roles.account(admin_id) or {}):
        raise roles.NotAnAdmin()
    before = settings()
    after = {**before, **new}

    def save(value: dict[str, Any]) -> Any:
        return supabase.table("notifier_state").upsert({"key": SETTINGS, "value": value}, on_conflict="key").execute().data

    now = before
    for name, action in SWITCHES.items():
        if after[name] != now[name]:
            now = {**now, name: after[name]}
            moderation.logged(admin_id, f"{action}_{'on' if after[name] else 'off'}", {}, lambda now=now: save(now))
    if after != now:
        moderation.logged(admin_id, "push_talking", {"room_name": _words(after)}, lambda: save(after))
    return after
