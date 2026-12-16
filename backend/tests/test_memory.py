"""Memory bounds: caches capped, rate-limit keys swept, big payloads kept out of memory,
the experience count computed without per-match copies, and the admin memory report."""

import asyncio
import random
from collections import defaultdict, deque
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.core import memory, rate_limit
from app.core.security import get_current_user
from app.main import app
from app.ml.features import EXPERIENCE_YEARS, FeatureEngine, Match
from app.services.api_cache import ApiCache
from app.services.football import FootballService, get_football_service
from app.services.player_index import build_index
from tests.test_api_cache import Counter, FakeStore
from tests.test_football_api import FakeProvider
from tests.test_player_index import PAYLOADS, CompetitionTeams


def run(coro):
    return asyncio.run(coro)


# -- experience ------------------------------------------------------------------------


def old_experience(matches, team, as_of):
    """The previous definition: the last 80 match dates up to the team's latest match
    before `as_of`, counted inside EXPERIENCE_YEARS of `as_of`."""
    days = [m.day for m in matches if team in (m.home, m.away) and m.day < as_of]
    horizon = as_of - timedelta(days=365 * EXPERIENCE_YEARS)
    return sum(1 for d in days[-80:] if d > horizon)


def test_experience_matches_the_previous_definition():
    rnd = random.Random(7)
    teams = ["A", "B", "C", "D"]
    day, matches = date(2000, 1, 1), []
    for _ in range(600):
        day += timedelta(days=rnd.choice([1, 2, 5, 30, 200]))
        home, away = rnd.sample(teams, 2)
        matches.append(Match(day, home, away, rnd.randint(0, 3), rnd.randint(0, 3), "Friendly", False))
    engine = FeatureEngine(matches)
    probes = [matches[i].day + timedelta(days=d) for i in range(0, 600, 7) for d in (0, 1)]
    for team in teams + ["Nobody"]:
        for as_of in probes + [date(1999, 1, 1), day + timedelta(days=5000)]:
            assert engine.experience(team, as_of) == old_experience(matches, team, as_of), (team, as_of)

    # 100 matches on consecutive days: only the last 80 count.
    burst = [Match(date(2020, 1, 1) + timedelta(days=i), "A", "B", 1, 0, "Friendly", False) for i in range(100)]
    burst_engine = FeatureEngine(burst)
    assert burst_engine.experience("A", date(2021, 1, 1)) == old_experience(burst, "A", date(2021, 1, 1)) == 80


# -- in-memory cache ---------------------------------------------------------------------


def test_memory_cache_evicts_the_least_recently_used(monkeypatch):
    monkeypatch.setattr(ApiCache, "_MAX_MEMORY_ENTRIES", 3)
    cache = ApiCache()

    async def go():
        for key in ("a", "b", "c"):
            await cache.get_or_fetch(key, "p", 60, Counter(key))
        await cache.get_or_fetch("a", "p", 60, Counter())  # "a" used again: "b" is now the oldest
        await cache.get_or_fetch("d", "p", 60, Counter("d"))

    run(go())
    assert cache.memory_entries() == 3
    assert [k for k in ("a", "b", "c", "d") if cache._recall(k)] == ["a", "c", "d"]


def test_memory_cache_keeps_payload_bytes_under_budget(monkeypatch):
    monkeypatch.setattr(ApiCache, "_MAX_MEMORY_BYTES", 1000)
    cache = ApiCache()

    async def go():
        for i in range(10):
            await cache.get_or_fetch(f"k{i}", "p", 60, Counter("x" * 300))  # ~330 bytes as JSON each
        await cache.get_or_fetch("huge", "p", 60, Counter("x" * 5000))

    run(go())
    assert cache._recall("huge")  # one entry over budget is still kept: it is the newest
    assert cache.memory_entries() == 1 and cache.memory_bytes() == len('{"value": "%s", "n": 1}' % ("x" * 5000))
    cache.clear_memory()
    assert cache.memory_bytes() == 0


def test_unremembered_payloads_go_to_the_store_only():
    store = FakeStore()
    cache, fetch = ApiCache(store), Counter("season")
    first = run(cache.get_or_fetch("big", "p", 60, fetch, remember=False))
    assert cache.memory_entries() == 0 and "big" in store.rows
    second = run(cache.get_or_fetch("big", "p", 60, fetch, remember=False))  # served from the store
    assert fetch.calls == 1 and second.payload == first.payload and cache.memory_entries() == 0


def test_without_a_store_payloads_are_remembered_anyway():
    cache, fetch = ApiCache(), Counter()
    run(cache.get_or_fetch("k", "p", 60, fetch, remember=False))
    run(cache.get_or_fetch("k", "p", 60, fetch, remember=False))
    assert fetch.calls == 1 and cache.memory_entries() == 1


def test_fetch_locks_are_dropped_after_use():
    cache = ApiCache()

    async def go():
        fetch = Counter()
        await asyncio.gather(*(cache.get_or_fetch(f"k{i % 5}", "p", 60, fetch) for i in range(50)))
        return fetch.calls

    assert run(go()) == 5  # concurrent requests for one key still share a fetch
    assert cache._locks == {}


# -- rate limits -------------------------------------------------------------------------


def test_rate_limit_drops_idle_keys(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(rate_limit.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(rate_limit, "SWEEP_AT", 10)
    hits: dict[str, deque[float]] = defaultdict(deque)
    for i in range(10):
        rate_limit.allow(hits, f"user{i}", 5, 60)
    clock[0] += 30
    rate_limit.allow(hits, "user0", 5, 60)  # everyone still inside the window: nothing dropped
    assert len(hits) == 10
    clock[0] += 31  # user1..9 last seen 61s ago; user0 30s ago
    assert rate_limit.allow(hits, "new", 5, 60)
    assert sorted(hits) == ["new", "user0"]
    assert len(hits["user0"]) == 2  # a kept key keeps its hits: the limit still applies


# -- player index ------------------------------------------------------------------------


def test_player_index_is_built_without_keeping_team_lists_in_memory():
    store = FakeStore()
    svc = FootballService(cache=ApiCache(store), fd=CompetitionTeams(PAYLOADS), tsdb=FakeProvider("thesportsdb", {}))
    assert run(svc.player_index()) == build_index(PAYLOADS)
    assert svc.cache.memory_entries() == 0 and store.rows  # in the shared store only


# -- memory report -----------------------------------------------------------------------


def test_memory_mb_reports_current_and_peak():
    mem = memory.memory_mb()
    assert 0 < mem["rss"] <= mem["peak"]
    memory.release()  # safe to call anywhere


def test_health_memory_is_admin_only():
    svc = FootballService(cache=ApiCache(), fd=FakeProvider("football-data.org", {}), tsdb=FakeProvider("thesportsdb", {}))
    app.dependency_overrides[get_football_service] = lambda: svc
    client = TestClient(app)
    try:
        assert client.get("/health/memory").status_code == 401  # signed out
        app.dependency_overrides[get_current_user] = lambda: {"id": "u2", "app_metadata": {}}
        assert client.get("/health/memory").status_code == 403
        app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {"role": "admin"}}
        body = client.get("/health/memory").json()
        assert body["rss"] > 0 and body["peak"] >= body["rss"] and body["cache_entries"] == 0
    finally:
        app.dependency_overrides.clear()
