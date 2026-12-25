"""The list of all accounts, kept for a moment: one visit to /admin asks for it several times at once.

Only for showing. What decides something asks again: roles.account(), and announcements load their own list."""

from __future__ import annotations

import time
from threading import Lock
from typing import Any, Callable

KEEP_SECONDS = 30

_kept: dict[str, Any] = {"at": float("-inf"), "users": []}
_loading = Lock()  # requests at the same moment wait for one load


def forget() -> None:
    """Call it after an account changed. A list that is being loaded now isn't kept either."""
    global _kept
    _kept = {"at": float("-inf"), "users": []}


def everyone(load: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Every account, up to KEEP_SECONDS old. `load` gets them from Supabase."""
    with _loading:
        kept = _kept
        if time.monotonic() - kept["at"] < KEEP_SECONDS:
            return kept["users"]
        users = load()
        kept.update(at=time.monotonic(), users=users)  # lost if forget() was called meanwhile
        return users


def by_id(ids: list[str | None], load: Callable[[], list[dict[str, Any]]]) -> dict[str, dict[str, Any]]:
    """Every account by id. Loaded again if one of these `ids` is missing: it is newer than the list."""
    users = {u["id"]: u for u in everyone(load)}
    if any(i and i not in users for i in ids):
        forget()
        users = {u["id"]: u for u in everyone(load)}
    return users
