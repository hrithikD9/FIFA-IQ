"""Per-user sliding-window rate limits, kept in memory.

Limits are per worker process, which is why the backend runs a single worker
(see app/main.py).
"""

from __future__ import annotations

import time
from collections import defaultdict, deque


def allow(hits: dict[str, deque[float]], key: str, limit: int, window_seconds: float) -> bool:
    """Record a request for `key` and say whether it is within `limit` per `window_seconds`."""
    now, recent = time.monotonic(), hits[key]
    while recent and now - recent[0] >= window_seconds:
        recent.popleft()
    if len(recent) >= limit:
        return False
    recent.append(now)
    return True


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float) -> None:
        self.limit, self.window_seconds = limit, window_seconds
        self.hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        return allow(self.hits, key, self.limit, self.window_seconds)
