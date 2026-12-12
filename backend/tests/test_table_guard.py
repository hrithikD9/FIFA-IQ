"""The Supabase cache level and request log switch off for good only when their table is missing;
any other error pauses them for a cool-down, then they try again."""

from postgrest.exceptions import APIError

from app.services import table_guard
from app.services.api_cache import CacheEntry, SupabaseStore
from app.services.providers import supabase_request_logger
from tests.fake_supabase import FakeSupabase

MISSING = APIError({"code": "PGRST205", "message": "Could not find the table 'public.api_cache' in the schema cache"})
MISSING_PG = APIError({"code": "42P01", "message": 'relation "public.api_request_logs" does not exist'})
TIMEOUT = APIError({"code": "57014", "message": "canceling statement due to statement timeout"})


class Flaky(FakeSupabase):
    """Raises the queued errors (one per query), then behaves normally."""

    def __init__(self, *errors: Exception) -> None:
        super().__init__()
        self.errors, self.calls = list(errors), 0

    def table(self, name):
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)
        return super().table(name)


def clock(monkeypatch, start=1000.0):
    now = {"t": start}
    monkeypatch.setattr(table_guard, "monotonic", lambda: now["t"])
    return now


def entry():
    return CacheEntry(payload={"a": 1}, fetched_at=0, expires_at=9e9)


def test_cache_store_stops_for_good_when_the_table_is_missing(monkeypatch):
    now = clock(monkeypatch)
    db = Flaky(MISSING)
    store = SupabaseStore(db)
    assert store.get("k") is None
    now["t"] += 3600
    store.set("k", "p", entry())
    assert store.get("k") is None and db.calls == 1


def test_cache_store_retries_after_a_cool_down(monkeypatch):
    now = clock(monkeypatch)
    db = Flaky(TIMEOUT)
    store = SupabaseStore(db)
    assert store.get("k") is None
    store.set("k", "p", entry())  # still cooling down: skipped
    assert db.calls == 1
    now["t"] += table_guard.COOL_DOWN_SECONDS
    store.set("k", "p", entry())
    assert store.get("k").payload == {"a": 1}


def test_request_log_stops_for_good_when_the_table_is_missing(monkeypatch):
    now = clock(monkeypatch)
    db = Flaky(MISSING_PG)
    log = supabase_request_logger(db)
    log({"provider": "p"})
    now["t"] += 3600
    log({"provider": "p"})
    assert db.calls == 1 and db.tables.get("api_request_logs") is None


def test_request_log_retries_after_a_cool_down(monkeypatch):
    now = clock(monkeypatch)
    db = Flaky(RuntimeError("connection reset"))
    log = supabase_request_logger(db)
    log({"provider": "a"})
    log({"provider": "b"})  # cooling down: dropped
    now["t"] += table_guard.COOL_DOWN_SECONDS
    log({"provider": "c"})
    assert [r["provider"] for r in db.tables["api_request_logs"]] == ["c"]
