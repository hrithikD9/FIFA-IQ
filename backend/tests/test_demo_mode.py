"""DEMO_MODE=1: outside data comes only from the api_cache snapshot; Supabase stays live."""

import asyncio
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core import demo
from app.core.security import get_current_user
from app.main import app
from app.routers import follows as follows_router
from app.routers import league as league_router
from app.services import league
from app.services.api_cache import ApiCache, CacheEntry
from app.services.football import FootballService
from app.services.history_showcase import fetch_wikipedia
from app.services.player_photos import fetch_pages
from app.services.providers import FootballDataProvider, NotInDemoSnapshot, TheSportsDbProvider
from tests.fake_supabase import FakeSupabase


class Store:
    def __init__(self, entries=None):
        self.entries = dict(entries or {})

    def get(self, key):
        return self.entries.get(key)

    def set(self, key, provider, entry):
        self.entries[key] = entry


def no_network(request):
    raise AssertionError(f"demo mode called {request.url}")


OLD = CacheEntry(payload={"cached": True}, fetched_at=0, expires_at=1)  # expired long ago


@pytest.fixture
def demo_on(monkeypatch):
    monkeypatch.setenv("DEMO_MODE", "1")


def test_snapshot_is_served_however_old_and_nothing_is_fetched(demo_on):
    fetched = []

    async def fetch():
        fetched.append(1)

    result = asyncio.run(ApiCache(Store({"k": OLD})).get_or_fetch("k", "p", 60, fetch))
    assert result.payload == {"cached": True} and not result.stale and not fetched


def test_data_missing_from_the_snapshot_is_an_error_not_a_fetch(demo_on):
    fetched = []

    async def fetch():
        fetched.append(1)

    with pytest.raises(NotInDemoSnapshot):
        asyncio.run(ApiCache(Store()).get_or_fetch("k", "p", 60, fetch))
    assert not fetched


def test_providers_and_wikipedia_are_never_called(demo_on):
    with pytest.raises(NotInDemoSnapshot):
        asyncio.run(FootballDataProvider(api_key="x", transport=httpx.MockTransport(no_network)).get("matches"))
    with pytest.raises(NotInDemoSnapshot):
        asyncio.run(fetch_pages(["Lamine Yamal"]))
    with pytest.raises(NotInDemoSnapshot):
        asyncio.run(fetch_wikipedia(["1930 FIFA World Cup"]))


def test_demo_database_must_be_a_separate_project(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://normal.supabase.co")
    monkeypatch.delenv("DEMO_SUPABASE_URL", raising=False)
    with pytest.raises(demo.DemoConfigError):
        demo.demo_database()
    monkeypatch.setenv("DEMO_SUPABASE_URL", "https://normal.supabase.co/")
    monkeypatch.setenv("DEMO_SUPABASE_SERVICE_ROLE_KEY", "k")
    with pytest.raises(demo.DemoConfigError):
        demo.demo_database()
    monkeypatch.setenv("DEMO_SUPABASE_URL", "https://demo.supabase.co")
    assert demo.demo_database() == ("https://demo.supabase.co", "k")


def test_status_says_whether_demo_mode_is_on(monkeypatch):
    client = TestClient(app)
    assert client.get("/api/v1/status").json() == {"demo": False, "news": False}
    monkeypatch.setenv("DEMO_MODE", "1")
    assert client.get("/api/v1/status").json() == {"demo": True, "news": False}


def test_following_and_saving_picks_still_work_in_demo_mode(demo_on, monkeypatch):
    """Sign-up itself is Supabase Auth (browser to Supabase), untouched by demo mode;
    what follows it (follows, picks) writes to the database as usual."""
    db = FakeSupabase()
    for module in (follows_router, league):
        monkeypatch.setattr(module, "supabase", db)
    monkeypatch.setattr(league_router, "_recent_picks", defaultdict(deque))
    kickoff = (datetime.now(timezone.utc) + timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
    raw = {"id": 7, "utcDate": kickoff, "status": "TIMED", "competition": {"code": "PD", "name": "Primera Division"},
           "homeTeam": {"id": 81, "name": "FC Barcelona"}, "awayTeam": {"id": 559, "name": "Sevilla FC"},
           "score": {"winner": None, "fullTime": {"home": None, "away": None}}}  # fmt: skip
    store = Store({"fd:matches/7?": CacheEntry(payload=raw, fetched_at=0, expires_at=1)})
    transport = httpx.MockTransport(no_network)
    svc = FootballService(ApiCache(store), FootballDataProvider(api_key="x", transport=transport), TheSportsDbProvider(transport=transport))
    monkeypatch.setattr(league_router, "get_football_service", lambda: svc)
    monkeypatch.setitem(league._club, "elo", None)  # model pick not needed here
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1"}
    try:
        client = TestClient(app)
        follow = client.post("/api/v1/follows/", json={"entity_type": "club", "entity_id": 81, "name": "FC Barcelona"})
        assert follow.status_code == 201
        pick = client.post("/api/v1/league/picks", json={"external_match_id": 7, "pick": "home"})
        assert pick.status_code == 200, pick.text
    finally:
        app.dependency_overrides.clear()
    assert db.tables["follows"][0]["user_id"] == "u1"
    assert db.tables["league_picks"][0]["external_match_id"] == 7
