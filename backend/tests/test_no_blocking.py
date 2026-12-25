"""Database calls (synchronous supabase-py) must never run on the event loop: they would block every request."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.routers import predictions as predictions_router
from app.routers import teams as teams_router
from tests.fake_supabase import FakeSupabase


class Fixtures:
    async def match(self, match_id):
        return {"status": "scheduled", "utc_date": "2027-06-01T18:00:00Z", "score": {}, "home_team": {"name": "Spain"}, "away_team": {"name": "France"}}


@pytest.fixture
def fake(monkeypatch):
    db = FakeSupabase()
    db.tables["teams"] = [{"id": 1, "name": "Spain", "league": "International", "xg_avg": 1.9, "possession_avg": 66.4}]

    def list_users(page, per_page):
        db.note_thread()
        return [{"id": "u1", "email": "a@b.c", "app_metadata": {"role": "admin"}}] if page == 1 else []

    db.auth = SimpleNamespace(admin=SimpleNamespace(list_users=list_users))
    for router in (admin_router, predictions_router, teams_router):
        monkeypatch.setattr(router, "supabase", db)
    monkeypatch.setattr(predictions_router, "get_football_service", lambda: Fixtures())
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {"role": "admin"}}
    yield db
    app.dependency_overrides.clear()


def test_handlers_work_without_blocking_the_event_loop(fake):
    client = TestClient(app)
    calls = [
        ("post", "/api/v1/predictions/save", {"home_team": "Spain", "away_team": "France", "external_match_id": 7}),
        ("get", "/api/v1/predictions/", None),
        ("get", "/api/v1/predictions/history", None),
        ("get", "/api/v1/teams/", None),
        ("get", "/api/v1/teams/1", None),
        ("get", "/api/v1/admin/teams", None),
        ("put", "/api/v1/admin/teams/1", {"xg_avg": 2.0}),
        ("get", "/api/v1/admin/telemetry", None),
        ("get", "/api/v1/admin/api-usage", None),
        ("get", "/api/v1/admin/overview", None),
        ("get", "/api/v1/admin/users", None),
    ]
    for method, path, body in calls:
        resp = client.request(method, path, json=body)
        assert resp.status_code < 300, (path, resp.text)
    assert len(client.get("/api/v1/predictions/history").json()) == 1
    assert fake.loop_calls == 0
