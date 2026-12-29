"""How much the server sends out by itself: request line, headers and body of its requests, by where they go. The host limits it per month.

Only sums, in memory, and one log line an hour. A group is the name of a service or, for Supabase, of a table or function, never an address.
Answers to visitors aren't counted, nor what the network adds (TLS, about 2 KB for each new connection), nor two small requests of the daily jobs.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections import Counter
from threading import Lock
from typing import Any

import httpx

logger = logging.getLogger(__name__)

EVERY = 3600
BIGGEST = 5  # groups in the log line
MOST_GROUPS = 100  # more than the app has; the rest would be counted together
OTHER = "other"
SUPABASE = "supabase"
_PATH = re.compile(r"/rest/v1/(?:rpc/)?([a-z_]+)$")
_PARTS = {"/auth/v1/": "sign-in", "/storage/v1/": "photos", "/realtime/v1/": "live messages"}

_sent: Counter[str] = Counter()
_lock = Lock()  # requests to Supabase run in threads


def size(request: httpx.Request) -> int:
    """Bytes of an HTTP/1.1 request."""
    line = len(request.method) + len(request.url.raw_path) + len("  HTTP/1.1\r\n")
    headers = sum(len(name) + len(value) + len(": \r\n") for name, value in request.headers.raw)
    return line + headers + len("\r\n") + int(request.headers.get("Content-Length", 0))


def _supabase_group(path: str) -> str:
    table = _PATH.search(path)
    part = table[1] if table else next((name for start, name in _PARTS.items() if start in path), OTHER)
    return f"{SUPABASE} {part}"


def _count(service: str, request: httpx.Request) -> None:
    """Never raises: a request must not fail because it can't be counted."""
    try:
        group, sent = _supabase_group(request.url.path) if service == SUPABASE else service, size(request)
        with _lock:
            _sent[group if group in _sent or len(_sent) < MOST_GROUPS else OTHER] += sent
    except Exception as exc:
        logger.warning("A request couldn't be counted (%s)", type(exc).__name__)


def hooks(service: str) -> dict[str, list[Any]]:
    """`event_hooks` for an httpx.Client: each request is counted, also a second try."""
    return {"request": [lambda request: _count(service, request)]}


def async_hooks(service: str) -> dict[str, list[Any]]:
    """The same for an httpx.AsyncClient."""

    async def count(request: httpx.Request) -> None:
        _count(service, request)

    return {"request": [count]}


def take() -> Counter[str]:
    """Bytes by group since the last time."""
    with _lock:
        sent = Counter(_sent)
        _sent.clear()
    return sent


def shown(sent: Counter[str]) -> str:
    biggest = ", ".join(f"{group} {count / 1e6:.2f}" for group, count in sent.most_common(BIGGEST))
    return f"{sum(sent.values()) / 1e6:.2f} MB" + (f" (most: {biggest})" if biggest else "")


async def outbound_log_loop() -> None:
    while True:
        await asyncio.sleep(EVERY)
        logger.info("Sent out in the last hour: %s", shown(take()))
