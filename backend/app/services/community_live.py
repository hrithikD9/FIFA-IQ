"""Live messages in Community: private Realtime broadcasts, one channel per room. Only this backend sends them.

Each room's channel has a secret name, chat_rooms.channel. Supabase checks who may listen only when a browser joins
the channel, so the database gives the room a new one when someone may no longer listen (supabase_community.sql).
Two events:

    update   {"messages": [...], "removed": [message ids]}: new messages (without `is_mine`) and removed ones
    moved    {}: the room has a new channel. Ask the backend for the room again; it says which one, if you may listen.
             It is sent on the old channel, where people who may no longer listen still are: so never the new name.

Whoever joins a channel should load the messages after joining it, so that none is missed in between.

Supabase allows 100 Realtime messages a second for the whole project, and one broadcast counts once for every listener.
So new messages are collected and sent together, at most once a second and more slowly with more people online.

If Realtime is down or refuses, nothing here fails: open pages compare `last_message_id` once a minute.

Synchronous calls: use through run_in_threadpool.
"""

from __future__ import annotations

import asyncio
import logging
import time
from threading import Lock
from typing import Any, Callable, TypeVar

import httpx
from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import community_online
from app.services.paging import all_rows, chunks

logger = logging.getLogger(__name__)
T = TypeVar("T")

IDLE_SECONDS = 0.2  # how often it looks for new messages
SHORTEST_PAUSE = 1.0
UNKNOWN_PAUSE = 4.0  # while it isn't known how many people are online, or the database doesn't answer
LISTENERS_A_SECOND = 50  # half of what Supabase allows: notifications and comments need some too
MESSAGES_IN_ONE = 50
ROOMS_AT_ONCE = 40

_http = httpx.Client(timeout=3)
_waiting: dict[int, dict[str, list[Any]]] = {}  # room id: what is sent next
_waiting_lock = Lock()
_channel_lock = Lock()  # nothing is sent while a room moves: it could go to the old channel


def topic(channel: str) -> str:
    return f"room:{channel}"


def _broadcast(events: list[tuple[str, str, dict[str, Any]]]) -> None:
    """Send events: (channel, event, payload). Never raises. Supabase also answers 202 when it drops a message."""
    if not events:
        return
    messages = [{"topic": topic(channel), "event": event, "payload": payload, "private": True} for channel, event, payload in events]
    url = f"{str(supabase.supabase_url).rstrip('/')}/realtime/v1/api/broadcast"
    try:
        answer = _http.post(url, headers={"apikey": supabase.supabase_key}, json={"messages": messages}).raise_for_status()
        logger.info("Community: sent live to %d room(s): %s. Realtime answered %d", len(messages), ", ".join(sorted({m["event"] for m in messages})), answer.status_code)
    except httpx.HTTPStatusError as exc:
        logger.warning("Community: Realtime refused live messages (%d: %s)", exc.response.status_code, exc.response.text[:200])
    except httpx.HTTPError as exc:
        logger.warning("Community: live messages weren't sent (%s: %s)", type(exc).__name__, exc)


# -- new and removed messages ----------------------------------------------------------------
def add(room_id: int, message: dict[str, Any]) -> None:
    """Send a new message to the room's listeners shortly. Everyone gets the same one: nothing in it may be only for its author."""
    with _waiting_lock:
        _waiting.setdefault(room_id, {"messages": [], "removed": []})["messages"].append(message)


def remove(room_id: int, message_id: int) -> None:
    """Tell the room's listeners shortly that a message is gone. If it wasn't sent yet, it isn't sent at all."""
    with _waiting_lock:
        waiting = _waiting.setdefault(room_id, {"messages": [], "removed": []})
        waiting["messages"] = [m for m in waiting["messages"] if m["id"] != message_id]
        waiting["removed"].append(message_id)


def flush() -> float:
    """Send what is waiting. Returns how many seconds to wait before the next time."""
    with _waiting_lock:
        batch = dict(_waiting)
        _waiting.clear()
    try:
        with _channel_lock:
            rooms = supabase.table("chat_rooms").select("id, kind, channel").in_("id", list(batch)).execute().data
            events = []
            for room in rooms:
                waiting = batch[room["id"]]
                parts = list(chunks(waiting["messages"], MESSAGES_IN_ONE)) or [[]]
                events += [(room["channel"], "update", {"messages": part, "removed": waiting["removed"] if i == 0 else []}) for i, part in enumerate(parts)]
            _broadcast(events)
    except Exception as exc:
        logger.warning("Community: live messages weren't sent (%s: %s)", type(exc).__name__, exc)
        return UNKNOWN_PAUSE
    online = community_online.counter()
    listeners = [online(room) for room in rooms]
    if None in listeners:
        return UNKNOWN_PAUSE
    return max(SHORTEST_PAUSE, sum(listeners) / LISTENERS_A_SECOND)


async def sender_loop() -> None:
    while True:
        await asyncio.sleep(await run_in_threadpool(flush) if _waiting else IDLE_SECONDS)


# -- rooms that move to a new channel ----------------------------------------------------------
def _channels() -> dict[int, str]:
    return {r["id"]: r["channel"] for r in all_rows(lambda: supabase.table("chat_rooms").select("id, channel").order("id"))}


def moving(act: Callable[[], T]) -> T:
    """Do something that may move rooms to new channels, and tell those who listen to the old ones at once."""
    with _channel_lock:
        before = _channels()
        try:
            return act()
        finally:  # also after an error: the change may have been saved before the answer was lost
            try:
                after = _channels()
            except Exception as exc:
                logger.warning("Community: channels not read (%s: %s), telling every room", type(exc).__name__, exc)
                after = {}
            moved = [(channel, "moved", {}) for room_id, channel in before.items() if after.get(room_id) != channel]
            for i, part in enumerate(chunks(moved, ROOMS_AT_ONCE)):
                if i:
                    time.sleep(1)  # Supabase's limit is per second
                _broadcast(part)
