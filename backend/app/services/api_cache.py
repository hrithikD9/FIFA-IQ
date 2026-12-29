"""Two-level cache for external football API responses.

Level 1 is an in-process dict (fast, per worker). Level 2 is the Supabase
``api_cache`` table (shared across workers and restarts). If the provider call
fails, the most recent stale copy is served instead of an error, so the UI keeps
working when the free-tier rate limit is hit or the provider is down.

The host limits what the server sends out, so the table doesn't get every copy (``_save``): short-lived ones at
most every 10 minutes, and for one that is the same as before only its times. So the table can be older than
memory, and the newer of the two always counts (``_newest``).

If the ``api_cache`` table does not exist yet, the Supabase level is disabled
and the cache keeps working in memory only. Other Supabase errors pause that level
for a few minutes, then it is tried again (see table_guard.py).
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator, Awaitable, Callable, Protocol

from postgrest.types import CountMethod, ReturnMethod
from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.services.providers import NotInDemoSnapshot
from app.services.table_guard import TableGuard

logger = logging.getLogger(__name__)

TtlSpec = int | Callable[[Any], int]

SHORT_SECONDS = 300  # a copy that is good for no longer than this
SAVE_SHORT_EVERY = 600  # goes to the table only so often


@dataclass
class CacheEntry:
    payload: Any
    fetched_at: float
    expires_at: float

    @property
    def is_fresh(self) -> bool:
        return time.time() < self.expires_at


@dataclass
class CacheResult:
    payload: Any
    fetched_at: float
    stale: bool


class PersistentStore(Protocol):
    def get(self, key: str) -> CacheEntry | None: ...

    def set(self, key: str, provider: str, entry: CacheEntry) -> bool:
        """Whether it was saved."""
        ...

    def touch(self, key: str, before: float, entry: CacheEntry) -> bool:
        """Save only the times of `entry`, if the copy that is there was fetched at `before`. Whether there was one."""
        ...


class SupabaseStore:
    """Persistent cache level backed by the public.api_cache table."""

    def __init__(self, client: Any) -> None:
        self._client = client
        self._guard = TableGuard("api_cache", "backend/supabase_football_api.sql")

    def get(self, key: str) -> CacheEntry | None:
        if not self._guard.available:
            return None
        try:
            resp = (
                self._client.table("api_cache")
                .select("payload, fetched_at, expires_at")
                .eq("cache_key", key)
                .limit(1)
                .execute()
            )
        except Exception as exc:  # table missing, network, etc.
            self._guard.failed(exc)
            return None
        rows = resp.data or []
        if not rows:
            return None
        row = rows[0]
        return CacheEntry(
            payload=row["payload"],
            fetched_at=_parse_ts(row["fetched_at"]),
            expires_at=_parse_ts(row["expires_at"]),
        )

    def set(self, key: str, provider: str, entry: CacheEntry) -> bool:
        if not self._guard.available:
            return False
        try:
            self._client.table("api_cache").upsert(
                {
                    "cache_key": key,
                    "provider": provider,
                    "payload": entry.payload,
                    "fetched_at": _to_iso(entry.fetched_at),
                    "expires_at": _to_iso(entry.expires_at),
                },
                on_conflict="cache_key",
            ).execute()
        except Exception as exc:
            self._guard.failed(exc)
            return False
        return True

    def touch(self, key: str, before: float, entry: CacheEntry) -> bool:
        if not self._guard.available:
            return False
        times = {"fetched_at": _to_iso(entry.fetched_at), "expires_at": _to_iso(entry.expires_at)}
        try:
            query = self._client.table("api_cache").update(times, count=CountMethod.exact, returning=ReturnMethod.minimal)
            return bool(query.eq("cache_key", key).eq("fetched_at", _to_iso(before)).execute().count)
        except Exception as exc:
            self._guard.failed(exc)
            return False


def _parse_ts(value: str) -> float:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def _to_iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


class ApiCache:
    _MAX_MEMORY_ENTRIES = 1000  # least recently used entries go first (they stay in the shared store)
    _MAX_MEMORY_BYTES = 12 * 2**20  # payload JSON size; as Python objects that is several times more

    def __init__(self, store: PersistentStore | None = None) -> None:
        self._memory: OrderedDict[str, CacheEntry] = OrderedDict()
        self._sizes: dict[str, int] = {}  # key -> payload JSON size
        self._bytes = 0
        self._saved: OrderedDict[str, tuple[float, bytes]] = OrderedDict()  # key -> (fetched_at, hash) of what this process last put in the store
        self._store = store
        self._locks: dict[str, list[Any]] = {}  # key -> [lock, holders and waiters], only while in use

    def memory_entries(self) -> int:
        return len(self._memory)

    def memory_bytes(self) -> int:
        return self._bytes

    def clear_memory(self) -> None:
        self._memory.clear()
        self._sizes.clear()
        self._bytes = 0

    def _recall(self, key: str) -> CacheEntry | None:
        entry = self._memory.get(key)
        if entry is not None:
            self._memory.move_to_end(key)
        return entry

    def _remember(self, key: str, entry: CacheEntry) -> None:
        size = len(json.dumps(entry.payload, default=str))
        self._bytes += size - self._sizes.get(key, 0)
        self._sizes[key] = size
        self._memory[key] = entry
        self._memory.move_to_end(key)
        while len(self._memory) > 1 and (
            len(self._memory) > self._MAX_MEMORY_ENTRIES or self._bytes > self._MAX_MEMORY_BYTES
        ):
            old, _ = self._memory.popitem(last=False)
            self._bytes -= self._sizes.pop(old)

    async def _newest(self, key: str, remember: bool = True) -> CacheEntry | None:
        """The newer copy of memory and the shared store. If that is the store's, memory gets it too (`remember`)."""
        held = self._memory.get(key)
        stored = await run_in_threadpool(self._store.get, key) if self._store is not None else None
        held = self._memory.get(key) or held  # it may have been replaced or dropped meanwhile
        if stored is None or (held is not None and held.fetched_at >= stored.fetched_at):
            return held
        if remember:
            self._remember(key, stored)
        return stored

    async def _save(self, key: str, provider: str, entry: CacheEntry) -> None:
        """To the shared store, with as little as possible to send."""
        if self._store is None:
            return
        at, digest = self._saved.get(key, (float("-inf"), None))
        if entry.expires_at - entry.fetched_at <= SHORT_SECONDS and 0 <= entry.fetched_at - at < SAVE_SHORT_EVERY:
            return
        new = hashlib.blake2b(json.dumps(entry.payload, default=str).encode(), digest_size=16).digest()
        done = new == digest and await run_in_threadpool(self._store.touch, key, at, entry)
        if done or await run_in_threadpool(self._store.set, key, provider, entry):
            self._saved[key] = (entry.fetched_at, new)
            self._saved.move_to_end(key)
            if len(self._saved) > self._MAX_MEMORY_ENTRIES:
                self._saved.popitem(last=False)
        else:  # nobody knows what is there now
            self._saved.pop(key, None)

    async def peek(self, key: str) -> CacheResult | None:
        """A fresh cached entry (memory, then the shared store), without fetching."""
        entry = self._recall(key) or await self._newest(key)
        if entry is not None and (entry.is_fresh or demo_mode()):
            return CacheResult(entry.payload, entry.fetched_at, stale=False)
        return None

    async def saved(self, key: str) -> Any | None:
        """What is saved under a key, however old, from memory or the shared store. Never fetches, and doesn't keep it in memory."""
        entry = self._memory.get(key) or await self._newest(key, remember=False)
        return entry.payload if entry else None

    def remembered(self, prefix: str) -> list[CacheEntry]:
        """What this process holds under keys that start like this, the newest first, however old."""
        return sorted((e for k, e in self._memory.items() if k.startswith(prefix)), key=lambda e: e.fetched_at, reverse=True)

    async def put(self, key: str, provider: str, payload: Any, ttl: int) -> None:
        """Store a value computed elsewhere (e.g. one item of a batch request)."""
        now = time.time()
        entry = CacheEntry(payload=payload, fetched_at=now, expires_at=now + ttl)
        self._remember(key, entry)
        await self._save(key, provider, entry)

    @contextlib.asynccontextmanager
    async def _key_lock(self, key: str) -> AsyncIterator[None]:
        """One in-flight fetch per key: concurrent requests wait for the first one. The lock
        is dropped once nobody holds or waits for it, so keys don't pile up."""
        slot = self._locks.setdefault(key, [asyncio.Lock(), 0])
        slot[1] += 1
        try:
            async with slot[0]:
                yield
        finally:
            slot[1] -= 1
            if not slot[1]:
                self._locks.pop(key, None)

    async def get_or_fetch(
        self,
        key: str,
        provider: str,
        ttl: TtlSpec,
        fetcher: Callable[[], Awaitable[Any]],
        remember: bool = True,
    ) -> CacheResult:
        """`remember=False`: a big payload read once per background job (e.g. a past season)
        goes to the shared store only, not this process's memory, when there is a store."""
        if demo_mode():  # the snapshot only, however old; never the provider
            snapshot = await self.peek(key)
            if snapshot is None:
                raise NotInDemoSnapshot()
            return snapshot
        remember = remember or self._store is None
        entry = self._recall(key)
        if entry and entry.is_fresh:
            return CacheResult(entry.payload, entry.fetched_at, stale=False)

        async with self._key_lock(key):
            entry = self._recall(key)
            if entry and entry.is_fresh:
                return CacheResult(entry.payload, entry.fetched_at, stale=False)

            entry = await self._newest(key, remember)
            if entry and entry.is_fresh:
                return CacheResult(entry.payload, entry.fetched_at, stale=False)

            try:
                payload = await fetcher()
            except Exception:
                if entry is not None:
                    logger.warning("Serving stale cache for %s after provider error", key)
                    return CacheResult(entry.payload, entry.fetched_at, stale=True)
                raise

            seconds = ttl(payload) if callable(ttl) else ttl
            now = time.time()
            fresh = CacheEntry(payload=payload, fetched_at=now, expires_at=now + seconds)
            if remember:
                self._remember(key, fresh)
                await self._save(key, provider, fresh)
            elif self._store is not None:  # its only place, so always all of it
                await run_in_threadpool(self._store.set, key, provider, fresh)
            return CacheResult(payload, now, stale=False)


def ttl_seconds(*, minutes: int = 0, hours: int = 0, days: int = 0) -> int:
    return int(timedelta(minutes=minutes, hours=hours, days=days).total_seconds())
