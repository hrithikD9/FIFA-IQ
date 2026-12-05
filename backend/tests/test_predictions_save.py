"""Saving predictions: one row per real fixture, and manual saves never overwrite each other."""

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import predictions as predictions_router
from app.services.providers import ProviderError
from tests.fake_supabase import FakeSupabase


class NoFixtures:
    async def match(self, match_id):
        raise ProviderError()


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    monkeypatch.setattr(predictions_router, "supabase", fake)
    monkeypatch.setattr(predictions_router, "get_football_service", lambda: NoFixtures())
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {}}
    yield fake
    app.dependency_overrides.clear()


def save(body):
    resp = TestClient(app).post("/api/v1/predictions/save", json={"home_team": "Spain", "away_team": "France", **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_two_fixtures_of_the_same_pairing_keep_two_rows(db):
    save({"external_match_id": 101})
    save({"external_match_id": 202})
    rows = db.tables["predictions"]
    assert sorted(r["external_match_id"] for r in rows) == [101, 202]
    assert len({r["match_id"] for r in rows}) == 2
    assert sorted(m["external_match_id"] for m in db.tables["matches"]) == [101, 202]


def test_resaving_the_same_fixture_updates_one_row(db):
    save({"external_match_id": 101})
    save({"external_match_id": 101, "neutral": True})
    assert len(db.tables["predictions"]) == 1
    assert len(db.tables["matches"]) == 1


def test_manual_saves_never_overwrite_each_other(db):
    save({})
    save({"neutral": True})
    assert len(db.tables["predictions"]) == 2
    assert len(db.tables["matches"]) == 2


def test_legacy_row_for_the_fixture_is_updated_not_duplicated(db):
    # Saved before the fix: linked to the fixture through a shared per-pairing match row.
    db.tables["matches"] = [{"id": 900, "home_team_id": 1, "away_team_id": 2}]
    db.tables["predictions"] = [
        {"id": 901, "user_id": "u1", "match_id": 900, "external_match_id": 101,
         "win_prob_home": 0.2, "draw_prob": 0.3, "win_prob_away": 0.5}
    ]  # fmt: skip
    save({"external_match_id": 101})
    rows = db.tables["predictions"]
    assert len(rows) == 1 and rows[0]["id"] == 901 and rows[0]["win_prob_home"] != 0.2


def test_history_returns_every_saved_prediction(db):
    save({"external_match_id": 101})
    save({"external_match_id": 202})
    save({})
    history = TestClient(app).get("/api/v1/predictions/history").json()
    assert len(history) == 3
    assert all(h["home_team"]["name"] == "Spain" for h in history)
