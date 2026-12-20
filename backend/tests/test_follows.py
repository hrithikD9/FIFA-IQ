import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import follows as follows_router
from app.routers.follows import seed_rows
from tests.fake_supabase import FakeSupabase


FAVORITES = {
    "club": {"id": 57, "name": "Arsenal FC", "crest": "https://c/57.png", "league": "Premier League"},
    "national_team": {"id": 762, "name": "Argentina", "crest": "https://c/762.png"},
    "players": [{"id": 7, "name": "Bukayo Saka", "position_group": "ATT", "team_id": 57}],
}


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    monkeypatch.setattr(follows_router, "supabase", fake)
    return fake


def client_for(user):
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.clear()


def user(uid="u1", favorites=None):
    return {"id": uid, "user_metadata": {"favorites": favorites} if favorites else {}}


def test_seed_rows_from_signup_favourites():
    rows = seed_rows("u1", FAVORITES)
    assert [(r["entity_type"], r["entity_id"]) for r in rows] == [("club", 57), ("national_team", 762), ("player", 7)]
    assert rows[0]["meta"] == {"league": "Premier League", "favourite": True}
    assert rows[2]["meta"]["team_id"] == 57 and all(r["user_id"] == "u1" for r in rows)
    assert seed_rows("u1", None) == []


def test_first_list_seeds_signup_favourites_once(db):
    client = client_for(user(favorites=FAVORITES))
    follows = client.get("/api/v1/follows/").json()["follows"]
    assert [f["name"] for f in follows] == ["Arsenal FC", "Argentina", "Bukayo Saka"]
    # Unfollowing a seeded favourite must not bring it back on the next load.
    assert client.delete("/api/v1/follows/club/57").status_code == 204
    names = [f["name"] for f in client.get("/api/v1/follows/").json()["follows"]]
    assert names == ["Argentina", "Bukayo Saka"]


def test_users_without_favourites_are_seeded_later(db):
    client = client_for(user())
    assert client.get("/api/v1/follows/").json()["follows"] == []
    assert db.db.get("follow_seeds", []) == []  # will retry once the profile is completed


def test_follow_is_idempotent_and_per_user(db):
    a = client_for(user("a"))
    body = {"entity_type": "player", "entity_id": 37428, "name": "Raphinha", "meta": {"team_id": 81}}
    assert a.post("/api/v1/follows/", json=body).status_code == 201
    assert a.post("/api/v1/follows/", json=body).status_code == 201
    assert len(a.get("/api/v1/follows/").json()["follows"]) == 1

    b = client_for(user("b"))
    assert b.get("/api/v1/follows/").json()["follows"] == []  # never sees user a's follows
    assert b.delete("/api/v1/follows/player/37428").status_code == 204
    assert len(client_for(user("a")).get("/api/v1/follows/").json()["follows"]) == 1  # b can't remove a's


@pytest.mark.parametrize(
    "body",
    [
        {"entity_type": "league", "entity_id": 1, "name": "x"},
        {"entity_type": "club", "entity_id": 0, "name": "x"},
        {"entity_type": "club", "entity_id": 5, "name": ""},
        {"entity_type": "club", "entity_id": 5, "name": "x", "meta": {f"k{i}": 1 for i in range(9)}},  # 9 keys
        {"entity_type": "club", "entity_id": 5, "name": "x", "meta": {"league": "x" * 1100}},  # over 1 KB
        {"entity_type": "club", "entity_id": 5, "name": "x", "meta": {"blob": ["y" * 100] * 20}},  # big nested value
    ],
)
def test_follow_validation(db, body):
    assert client_for(user()).post("/api/v1/follows/", json=body).status_code == 422


def test_the_meta_the_app_sends_is_accepted(db):
    client = client_for(user())
    player = {"team_id": 81, "team_name": "FC Barcelona", "position_group": "ATT"}  # PlayerDetails
    assert client.post("/api/v1/follows/", json={"entity_type": "player", "entity_id": 7, "name": "P", "meta": player}).status_code == 201
    club = {"league": "Primera División"}  # TeamDetails, Scorecard, profile
    assert client.post("/api/v1/follows/", json={"entity_type": "club", "entity_id": 81, "name": "C", "meta": club}).status_code == 201
    eight = {f"k{i}": "v" for i in range(8)}  # the limit itself
    assert client.post("/api/v1/follows/", json={"entity_type": "club", "entity_id": 82, "name": "D", "meta": eight}).status_code == 201


def test_follow_limit(db, monkeypatch):
    monkeypatch.setattr(follows_router, "MAX_FOLLOWS", 1)
    client = client_for(user())
    assert client.post("/api/v1/follows/", json={"entity_type": "club", "entity_id": 1, "name": "A"}).status_code == 201
    assert client.post("/api/v1/follows/", json={"entity_type": "club", "entity_id": 2, "name": "B"}).status_code == 409


def test_missing_table_gives_a_friendly_message(monkeypatch):
    class Broken:
        def table(self, _):
            raise RuntimeError('relation "public.follows" does not exist')

    monkeypatch.setattr(follows_router, "supabase", Broken())
    resp = client_for(user()).get("/api/v1/follows/")
    assert resp.status_code == 503
    assert resp.json()["detail"] == "Following isn't available right now. Please try again in a moment."


def test_requires_sign_in():
    assert TestClient(app).get("/api/v1/follows/").status_code == 401
