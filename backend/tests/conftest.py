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


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def no_wikipedia_photos(monkeypatch):
    """Player photos never reach Wikipedia in tests: it answers "no photo" unless a test says otherwise."""

    async def none(players):
        return {p["key"]: None for p in players}

    monkeypatch.setattr("app.services.football.wikipedia_photos", none)


@pytest.fixture(autouse=True)
def job_status_db(monkeypatch):
    """Background-job status goes to an in-memory table, never a real Supabase project."""
    from app.services import jobs
    from tests.fake_supabase import FakeSupabase

    fake = FakeSupabase()
    monkeypatch.setattr(jobs, "supabase", fake)
    return fake
