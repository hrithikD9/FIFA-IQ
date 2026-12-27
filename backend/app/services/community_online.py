"""How many people are online in Community. Only numbers, never who.

Every open page asks for the room list once a minute, and that counts as being online for two. It is kept
in memory only, so after a start nothing is known until every open page has asked once: until then the
answer is None, not a number that is too low.
"""

from __future__ import annotations

import time
from collections import Counter
from threading import Lock
from typing import Any, Callable

ONLINE_SECONDS = 120
UNKNOWN_SECONDS = 60

_started = time.monotonic()
_seen: dict[str, tuple[float, set[int]]] = {}  # user id: when, and the club rooms they are in
_lock = Lock()


def seen(user_id: str, club_rooms: set[int]) -> None:
    with _lock:
        _seen[user_id] = (time.monotonic(), club_rooms)


def others(user_id: str) -> Counter[int]:
    """How many other people are online in each club room. Empty while nobody knows yet."""
    now = time.monotonic()
    if now - _started < UNKNOWN_SECONDS:
        return Counter()
    with _lock:
        return Counter(room for i, (at, rooms) in _seen.items() if i != user_id and now - at < ONLINE_SECONDS for room in rooms)


def counter() -> Callable[[dict[str, Any]], int | None]:
    """A function that gives the number of people online for a room: its members in a club room, else everyone."""
    now = time.monotonic()
    with _lock:
        for user_id in [u for u, (at, _) in _seen.items() if now - at >= ONLINE_SECONDS]:
            del _seen[user_id]
        everyone = len(_seen)
        in_room = Counter(room for _, rooms in _seen.values() for room in rooms)
    if now - _started < UNKNOWN_SECONDS:
        return lambda room: None
    return lambda room: in_room[room["id"]] if room["kind"] == "club" else everyone
