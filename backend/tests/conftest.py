"""Shared test setup.

Dummy Supabase settings let app.database import without a real project; the
football tests replace every network dependency with in-memory fakes.
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

os.environ.setdefault("SUPABASE_URL", "http://localhost:54321")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key")
# Endpoint tests use the deterministic baseline; the DL model has its own tests.
os.environ.setdefault("PREDICTION_MODEL", "baseline")
# Background jobs never run in tests.
os.environ["FOOTBALL_WARMUP"] = "0"
os.environ["NOTIFIER"] = "0"
os.environ["PHOTO_LINKS"] = "0"
# AI: dummy keys set before app.database runs load_dotenv() (which never overrides),
# so a real key from backend/.env can't reach a test. Real AI calls are blocked below.
os.environ["AI_PROVIDER"] = "gemini"
os.environ["GEMINI_API_KEY"] = "test-gemini-key"
os.environ["ANTHROPIC_API_KEY"] = "test-anthropic-key"
os.environ["GEMINI_MODEL"] = ""
os.environ["GEMINI_FALLBACK_MODELS"] = ""
os.environ["ANTHROPIC_MODEL"] = ""


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def no_wikipedia_photos(monkeypatch):
    """Player photos never reach Wikipedia in tests: it answers "no photo" unless a test says otherwise."""

    async def none(players):
        return {p["key"]: None for p in players}

    monkeypatch.setattr("app.services.football.wikipedia_photos", none)


@pytest.fixture(autouse=True)
def no_kept_accounts():
    """The admin pages' user list isn't kept from one test to the next."""
    from app.services import account_list

    account_list.forget()


@pytest.fixture(autouse=True)
def job_status_db(monkeypatch):
    """Background-job status goes to an in-memory table, never a real Supabase project."""
    from app.services import jobs
    from tests.fake_supabase import FakeSupabase

    fake = FakeSupabase()
    monkeypatch.setattr(jobs, "supabase", fake)
    return fake


@pytest.fixture(autouse=True)
def no_live_alerts(monkeypatch):
    """As if supabase_live_alerts.sql hadn't been run, and there were no key for API-Football. tests/live_alerts_db.py has its functions."""
    from app.services import live_events, live_watcher, match_alerts, match_watches
    from tests.fake_supabase import FakeSupabase

    fake = FakeSupabase()
    for module in (match_alerts, match_watches, live_watcher, live_events):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.delenv("API_FOOTBALL_KEY", raising=False)


@pytest.fixture(autouse=True)
def no_push(monkeypatch):
    """As if supabase_push.sql hadn't been run and there were no keys. tests/push_db.py has its functions."""
    from app.services import push_devices, push_sender
    from tests.fake_supabase import FakeSupabase

    monkeypatch.setattr(push_devices, "supabase", FakeSupabase())
    monkeypatch.setattr(push_sender, "_sender", None)
    for name in ("VAPID_PRIVATE_KEY", "VAPID_SUBJECT"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(autouse=True)
def no_weekly_email(monkeypatch):
    """As if supabase_weekly_email.sql hadn't been run and there were no key, and no email reaches the real Brevo. tests/weekly_db.py has its functions."""
    import httpx

    from app.services import brevo, club_pictures, weekly_choices, weekly_email, weekly_facts
    from tests.fake_supabase import FakeSupabase

    fake = FakeSupabase()
    for module in (weekly_choices, weekly_facts, club_pictures):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.setattr(club_pictures, "_saved", None)
    monkeypatch.setattr(weekly_email, "_mailer", None)
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    real = brevo.Brevo.__init__

    def refuse(request):
        raise AssertionError("a test tried to send a real email")

    monkeypatch.setattr(brevo.Brevo, "__init__", lambda self, transport=None: real(self, transport or httpx.MockTransport(refuse)))


@pytest.fixture(autouse=True)
def no_real_news(monkeypatch):
    """News starts switched off and empty, with an in-memory database, and no test asks the real ESPN."""
    import httpx

    from app.services import news, news_feed
    from tests.fake_supabase import FakeSupabase

    monkeypatch.setattr(news, "supabase", FakeSupabase())
    monkeypatch.setattr(news, "_news", None)
    real = news_feed.load

    def refuse(request):
        raise AssertionError("a test tried to load the real news")

    async def guarded(source, zone=None, transport=None):
        return await real(source, zone, transport or httpx.MockTransport(refuse))

    monkeypatch.setattr(news_feed, "load", guarded)


@pytest.fixture(autouse=True)
def no_real_community(monkeypatch):
    """Community has an empty in-memory database, and no live message leaves a test."""
    import httpx

    from app.services import community, community_live
    from tests.fake_supabase import FakeSupabase

    fake = FakeSupabase()
    fake.functions["chat_move_channels"] = lambda tables, params: None
    for module in (community, community_live):
        monkeypatch.setattr(module, "supabase", fake)

    def refuse(request):
        raise AssertionError("a test tried to send a real live message")

    monkeypatch.setattr(community_live, "_http", httpx.Client(transport=httpx.MockTransport(refuse)))
    monkeypatch.setattr(community_live, "_waiting", {})


@pytest.fixture(autouse=True)
def no_real_ai_calls(monkeypatch):
    """Any AI request without a test transport fails the test (no network, no quota)."""
    from app.services.ai import base

    real = base.make_client

    def guarded(transport=None, timeout=base.TIMEOUT_SECONDS):
        if transport is None:
            raise AssertionError("a test tried to make a real AI request")
        return real(transport, timeout)

    monkeypatch.setattr(base, "make_client", guarded)


@pytest.fixture(autouse=True)
def no_real_wikipedia_calls(monkeypatch):
    """A WikipediaProvider without a test transport fails the test instead of going online."""
    from app.services.providers import WikipediaProvider

    real = WikipediaProvider._get_client

    def guarded(self):
        if self._transport is None:
            raise AssertionError("a test tried to make a real Wikipedia request")
        return real(self)

    monkeypatch.setattr(WikipediaProvider, "_get_client", guarded)
