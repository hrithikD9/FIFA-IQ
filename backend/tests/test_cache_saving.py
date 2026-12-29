"""What the cache sends to the shared table (app/services/api_cache.py): short-lived copies every 10 minutes, unchanged ones without the payload. So the
table can be older than memory, and an older copy must never replace a newer one."""

import asyncio
from types import SimpleNamespace

import pytest

from app.services import api_cache, table_guard
from app.services.api_cache import ApiCache, CacheEntry, SupabaseStore
from tests.fake_supabase import FakeSupabase
from tests.pretend_supabase import PretendSupabase

MINUTE, HOUR = 60, 3600


class Store:
    """The table. `sent`: what went there, "all" or "times"."""

    def __init__(self):
        self.rows, self.sent, self.works = {}, [], True

    def get(self, key):
        return self.rows.get(key)

    def set(self, key, provider, entry):
        self.sent.append("all")
        if self.works:
            self.rows[key] = entry
        return self.works

    def touch(self, key, before, entry):
        self.sent.append("times")
        row = self.rows.get(key)
        if not row or row.fetched_at != before:
            return False
        self.rows[key] = CacheEntry(row.payload, entry.fetched_at, entry.expires_at)
        return True


@pytest.fixture
def clock(monkeypatch):
    clock = SimpleNamespace(now=1_800_000_000.0)
    monkeypatch.setattr(api_cache, "time", SimpleNamespace(time=lambda: clock.now))
    return clock


@pytest.fixture
def store():
    return Store()


def ask(cache, payload, ttl=MINUTE, key="k", **more):
    async def fetch():
        if isinstance(payload, Exception):
            raise payload
        return payload

    return asyncio.run(cache.get_or_fetch(key, "p", ttl, fetch, **more))


DOWN = RuntimeError("the provider is down")


# -- what is sent -----------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("ttl", [MINUTE, 5 * MINUTE])
def test_a_short_lived_copy_is_saved_once_in_10_minutes(clock, store, ttl):
    cache, saved_at = ApiCache(store), []
    for n in range(0, 3600, ttl):
        before = len(store.sent)
        assert ask(cache, {"n": n}, ttl).payload == {"n": n}
        saved_at += [n] * (len(store.sent) - before)
        clock.now += ttl
    assert saved_at == [0, 600, 1200, 1800, 2400, 3000] and set(store.sent) == {"all"}


def test_each_key_has_its_own_10_minutes(clock, store):
    cache = ApiCache(store)
    for key in "ab":
        ask(cache, {"of": key}, key=key)
    assert store.rows["a"].payload == {"of": "a"} and store.rows["b"].payload == {"of": "b"}


def test_one_that_becomes_long_lived_is_saved_at_once(clock, store):
    """A match that has just ended: its page is kept for a week."""
    cache = ApiCache(store)
    ask(cache, "live")
    clock.now += MINUTE
    ask(cache, "over", 7 * 24 * HOUR)
    assert store.rows["k"].payload == "over"


def test_an_unchanged_copy_is_saved_without_the_payload(clock, store):
    cache = ApiCache(store)
    for _ in range(3):
        ask(cache, {"table": [1, 2]}, HOUR)
        assert (store.rows["k"].fetched_at, store.rows["k"].expires_at) == (clock.now, clock.now + HOUR)
        clock.now += HOUR
    ask(cache, {"table": [2, 1]}, HOUR)
    assert store.sent == ["all", "times", "times", "all"] and store.rows["k"].payload == {"table": [2, 1]}


def test_if_the_row_is_gone_or_from_another_server_all_of_it_is_saved(clock, store):
    cache = ApiCache(store)
    ask(cache, "same", HOUR)
    clock.now += HOUR
    del store.rows["k"]
    ask(cache, "same", HOUR)
    assert store.sent == ["all", "times", "all"] and store.rows["k"].payload == "same"

    clock.now += HOUR
    store.rows["k"] = CacheEntry("of another server", clock.now - 90, clock.now - 30)
    ask(cache, "same", HOUR)
    assert store.sent[3:] == ["times", "all"] and store.rows["k"].payload == "same"


def test_after_a_save_that_failed_the_next_one_is_whole(clock, store):
    """Otherwise the old payload in the table would get the times of the new one."""
    cache = ApiCache(store)
    ask(cache, "old", HOUR)
    clock.now += HOUR
    store.works = False
    ask(cache, "new", HOUR)
    clock.now += HOUR
    store.works = True
    ask(cache, "new", HOUR)
    assert store.sent == ["all", "all", "all"] and store.rows["k"].payload == "new"

    store.works = False
    ask(cache, 1, key="short")
    clock.now += MINUTE
    store.works = True
    ask(cache, 2, key="short")  # doesn't wait 10 minutes
    assert store.rows["short"].payload == 2


def test_put_saves_the_same_way(clock, store):
    cache = ApiCache(store)
    for _ in range(2):
        asyncio.run(cache.put("photo", "p", {"url": "x"}, HOUR))
        clock.now += MINUTE
    assert store.sent == ["all", "times"]


@pytest.mark.parametrize("ttl", [MINUTE, HOUR])
def test_what_is_not_kept_in_memory_is_always_saved(clock, store, ttl):
    cache = ApiCache(store)
    for _ in range(4):
        ask(cache, "a whole season", ttl, remember=False)
        assert store.rows["k"].expires_at == clock.now + ttl
        clock.now += ttl
    assert store.sent == ["all"] * 4 and not cache.memory_entries()


def test_a_restart_starts_from_the_table(clock, store):
    ask(ApiCache(store), "before", 5 * MINUTE)
    clock.now += MINUTE
    assert ask(ApiCache(store), "after", 5 * MINUTE).payload == "before"  # still good
    clock.now += 5 * MINUTE
    assert ask(ApiCache(store), "after", 5 * MINUTE).payload == "after"


def test_no_second_copy_is_kept(clock, store):
    cache = ApiCache(store)
    cache._MAX_MEMORY_ENTRIES = 20
    for n in range(100):
        ask(cache, "x" * 5000, HOUR, key=f"k{n}")
    assert len(cache._saved) == 20 and all(len(digest) == 16 for _, digest in cache._saved.values())


# -- the newer one counts ----------------------------------------------------------------------------------------------
@pytest.fixture
def behind(clock, store):
    """Memory has 2:0, fetched 5 minutes ago and expired. The table still has 1:0."""
    cache = ApiCache(store)
    ask(cache, "1:0")
    clock.now += 4 * MINUTE
    ask(cache, "2:0")
    clock.now += 5 * MINUTE
    assert store.rows["k"].payload == "1:0"
    return cache


def test_if_the_provider_fails_the_newer_copy_is_the_old_answer(behind):
    for _ in range(2):
        answer = ask(behind, DOWN)
        assert (answer.payload, answer.stale) == ("2:0", True)


def test_memory_keeps_the_newer_copy(behind):
    ask(behind, DOWN)
    assert [entry.payload for entry in behind.remembered("k")] == ["2:0"]
    assert asyncio.run(behind.saved("k")) == "2:0"


def test_an_older_copy_that_is_still_good_does_not_count_either(behind, store, clock):
    store.rows["k"].expires_at = clock.now + HOUR
    assert asyncio.run(behind.peek("k")) is None
    assert ask(behind, "3:0").payload == "3:0"


@pytest.mark.parametrize("read", ["peek", "saved", "ask"])
def test_a_newer_copy_that_comes_while_the_table_is_read_stays(clock, store, read):
    cache = ApiCache(store)
    store.rows["k"] = CacheEntry("old", clock.now - 30, clock.now + 30)

    def slow(key):  # in a thread; meanwhile the newer one comes
        cache._remember("k", CacheEntry("new", clock.now, clock.now + 60))
        return store.rows["k"]

    store.get = slow
    got = asyncio.run({"peek": cache.peek, "saved": cache.saved}[read]("k")) if read != "ask" else ask(cache, DOWN)
    assert getattr(got, "payload", got) == "new" and cache.remembered("k")[0].payload == "new"


def test_a_newer_copy_that_is_dropped_from_memory_while_the_table_is_read_still_counts(behind, store):
    get = store.get
    store.get = lambda key: behind.clear_memory() or get(key)
    assert ask(behind, DOWN).payload == "2:0"


def test_a_newer_copy_of_another_server_is_taken(behind, store, clock):
    store.rows["k"] = CacheEntry("3:0", clock.now - 10, clock.now + 50)
    assert ask(behind, DOWN).payload == "3:0" and behind.remembered("k")[0].payload == "3:0"


# -- the real table ----------------------------------------------------------------------------------------------------
@pytest.fixture
def supabase():
    pretend = PretendSupabase()
    yield pretend
    pretend.close()


def test_with_the_real_client_only_the_times_go_out(clock, supabase, monkeypatch):
    clock.now += 0.123457  # Postgres keeps microseconds
    cache, table = ApiCache(SupabaseStore(supabase.client(monkeypatch))), supabase.db.tables
    payload = {"matches": ["x" * 1000] * 60}
    ask(cache, payload, HOUR)
    first = supabase.got["api_cache"]
    clock.now += HOUR
    ask(cache, payload, HOUR)
    second = supabase.got["api_cache"] - first
    assert first > 60_000 and second < 3_000  # a read and the times
    assert supabase.requests == {"GET api_cache": 2, "POST api_cache": 1, "PATCH api_cache": 1}
    [row] = table["api_cache"]
    assert row["payload"] == payload and row["fetched_at"] == api_cache._to_iso(clock.now)
    table["api_cache"][0] |= {"payload": "of another server", "fetched_at": api_cache._to_iso(clock.now - 1)}
    for saves in (2, 3):
        clock.now += HOUR
        ask(cache, payload, HOUR)
        assert supabase.requests["POST api_cache"] == saves and table["api_cache"][0]["payload"] == payload
        table["api_cache"].clear()


def test_while_the_table_is_away_nothing_counts_as_saved(clock, monkeypatch):
    db = FakeSupabase()
    cache = ApiCache(SupabaseStore(db))
    ask(cache, "a", HOUR)
    db.fail = "away"
    clock.now += HOUR
    assert ask(cache, "b", HOUR).payload == "b" and not cache._saved
    db.fail = None
    monkeypatch.setattr(table_guard, "monotonic", lambda: float("inf"))
    clock.now += HOUR
    ask(cache, "b", HOUR)
    assert db.tables["api_cache"][0]["payload"] == "b"
