"""Match comments: read, post, edit, delete, the word filter, the rate limits, names and fan tags."""

import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.main import app
from app.routers import comments as comments_router
from app.services import comments, profiles
from app.services.providers import ProviderNotFound, ProviderRateLimited
from tests.fake_supabase import FakeSupabase

BARCA, SEVILLA = {"id": 81, "name": "FC Barcelona"}, {"id": 559, "name": "Sevilla FC"}
SPAIN, FRANCE = {"id": 760, "name": "Spain"}, {"id": 773, "name": "France"}
MATCHES = {
    7: {"id": 7, "status": "finished", "is_international": False, "home_team": BARCA, "away_team": SEVILLA},
    8: {"id": 8, "status": "scheduled", "is_international": True, "home_team": SPAIN, "away_team": FRANCE},
    9: {"id": 9, "status": "live", "is_international": False, "home_team": BARCA, "away_team": None},
}
URL = "/api/v1/comments/matches/7"
GOOGLE = "https://lh3.googleusercontent.com/a/photo"
ANA = {"id": "u1-aaaa", "email": "ana@x.io", "user_metadata": {"full_name": "Ana", "avatar_url": GOOGLE},
       "app_metadata": {"provider": "google"}}  # fmt: skip
BEN = {"id": "u2-bbbb", "email": "ben@x.io", "user_metadata": {"full_name": "Ben"}, "app_metadata": {}}


class Football:
    async def match(self, match_id):
        if match_id not in MATCHES:
            raise ProviderNotFound()
        return MATCHES[match_id]


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    for module in (comments, profiles):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.setattr(comments_router, "get_football_service", lambda: Football())
    monkeypatch.setattr(comments_router, "post_limiter", RateLimiter(1000, 10))  # the real one has its own tests
    monkeypatch.setattr(comments_router, "edit_limiter", RateLimiter(1000, 60))
    yield fake
    app.dependency_overrides.clear()


def as_user(user):
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def post(user=ANA, body="Visca!", url=URL):
    return as_user(user).post(url, json={"body": body})


# -- posting -------------------------------------------------------------------------------
def test_post_saves_the_comment_with_the_authors_name_and_photo(db):
    resp = post(body="  দারুণ খেলা!\r\n\n\n\nVisca  ")
    assert resp.status_code == 201
    body = resp.json()
    assert body["body"] == "দারুণ খেলা!\n\nVisca"
    assert (body["author_name"], body["author_avatar"]) == ("Ana", GOOGLE)
    assert (body["like_count"], body["edited_at"], body["is_mine"]) == (0, None, True)
    row = db.tables["match_comments"][0]
    assert (row["external_match_id"], row["user_id"]) == (7, ANA["id"])
    assert ANA["email"] not in resp.text and ANA["id"] not in resp.text
    assert db.loop_calls == 0


@pytest.mark.parametrize("match_id", [7, 8, 9])
def test_comments_are_open_whatever_the_match_status(db, match_id):
    assert post(url=f"/api/v1/comments/matches/{match_id}").status_code == 201


@pytest.mark.parametrize("body", ["", "   ", "\n\t\n", "\u200b\u200b", "\x00"])
def test_an_empty_comment_is_refused(db, body):
    resp = post(body=body)
    assert resp.status_code == 422 and "match_comments" not in db.tables


def test_length_is_500_characters_in_any_language(db):
    assert post(body="ক" * 500).status_code == 201
    assert post(body=f"  {'x' * 500}  ").status_code == 201  # after trimming
    resp = post(body="ক" * 501)
    assert resp.status_code == 422 and resp.json()["detail"] == "Comments can be at most 500 characters."
    assert post(body="x" * 5000).status_code == 422
    assert len(db.tables["match_comments"]) == 2


def test_control_characters_postgres_refuses_are_removed(db):
    assert post(body="Go\x00al").json()["body"] == "Goal"


def test_unknown_fields_are_refused(db):
    for extra in ({"author_name": "Messi"}, {"fan_team_id": 81}, {"like_count": 99}, {"user_id": BEN["id"]}):
        assert as_user(ANA).post(URL, json={"body": "Hi", **extra}).status_code == 422


@pytest.mark.parametrize("body", ["fuck this", "তুই হারামি", "boka choda ref"])
def test_blocked_words_are_refused_in_posts_and_edits(db, body):
    resp = post(body=body)
    assert resp.status_code == 422 and "isn’t allowed" in resp.json()["detail"]
    comment_id = post(body="Clear foul").json()["id"]
    assert as_user(ANA).patch(f"/api/v1/comments/{comment_id}", json={"body": body}).status_code == 422
    assert [r["body"] for r in db.tables["match_comments"]] == ["Clear foul"]


def test_an_unknown_match_is_refused(db):
    assert post(url="/api/v1/comments/matches/999").status_code == 404
    assert "match_comments" not in db.tables


def test_football_data_being_busy_is_explained(db, monkeypatch):
    class Busy:
        async def match(self, match_id):
            raise ProviderRateLimited()

    monkeypatch.setattr(comments_router, "get_football_service", lambda: Busy())
    resp = post()
    assert resp.status_code == 503 and resp.json()["detail"] == ProviderRateLimited.public_message


# -- rate limits ---------------------------------------------------------------------------
def test_one_comment_every_ten_seconds_per_user(db, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr("app.core.rate_limit.time.monotonic", lambda: now[0])
    monkeypatch.setattr(comments_router, "post_limiter", RateLimiter(1, 10))
    assert post(body="fuck").status_code == 422  # refused: doesn't count
    first = post()
    assert first.status_code == 201
    assert post().status_code == 429
    assert as_user(ANA).delete(f"/api/v1/comments/{first.json()['id']}").status_code == 204
    assert post().status_code == 429  # deleting the comment doesn't reset the limit
    assert post(BEN).status_code == 201  # other users aren't affected
    now[0] += 10
    assert post().status_code == 201


def test_the_real_limits():
    assert (comments_router.post_limiter.limit, comments_router.post_limiter.window_seconds) == (1, 10)
    assert (comments_router.edit_limiter.limit, comments_router.edit_limiter.window_seconds) == (30, 60)


def test_edits_are_limited_too(db, monkeypatch):
    comment_id = post().json()["id"]
    monkeypatch.setattr(comments_router, "edit_limiter", RateLimiter(1, 60))
    edit = lambda: as_user(ANA).patch(f"/api/v1/comments/{comment_id}", json={"body": "Edited"}).status_code  # noqa: E731
    assert [edit(), edit()] == [200, 429]


# -- names and photos ----------------------------------------------------------------------
@pytest.mark.parametrize(
    "metadata",
    [{}, {"full_name": "x"}, {"full_name": "FIFA-IQ model"}, {"full_name": "Fuck You"}, {"full_name": 5}, {"full_name": "n" * 61}],
)
def test_a_missing_or_unfit_name_becomes_a_neutral_one(db, metadata):
    assert post({**BEN, "user_metadata": metadata}).json()["author_name"] == "Fan u2-b"


def test_a_photo_link_typed_into_the_metadata_is_ignored(db):
    user = {**BEN, "user_metadata": {"full_name": "Ben", "avatar_url": "https://evil.example/x.png", "custom_avatar_url": "https://evil.example/y.png"}}
    assert post(user).json()["author_avatar"] is None


def test_the_league_visibility_setting_does_not_apply(db):
    db.tables["profiles"] = [{"id": ANA["id"], "leaderboard_name": "Secret", "show_on_leaderboard": False}]
    assert post().json()["author_name"] == "Ana"


# -- fan tags ------------------------------------------------------------------------------
def follow(user, *entities, kind="club"):
    return [{"id": i, "user_id": user["id"], "entity_type": kind, "entity_id": e, "created_at": f"2026-12-0{i}"} for i, e in enumerate(entities, 1)]


def with_favourites(user, **favorites):
    return {**user, "user_metadata": {**user["user_metadata"], "favorites": {k: {"id": v} for k, v in favorites.items()}}}


def test_neutral_without_a_team_in_the_match(db):
    db.tables["follows"] = [*follow(ANA, 57), *follow(BEN, 81), *follow(ANA, 81, kind="player")]
    assert post(with_favourites(ANA, club=57)).json()["fan_team_id"] is None


def test_the_followed_team_gives_the_tag(db):
    db.tables["follows"] = follow(ANA, 57, 559)
    assert post(with_favourites(ANA, club=57)).json()["fan_team_id"] == 559


def test_following_both_the_favourite_wins_then_the_first_followed(db):
    db.tables["follows"] = follow(ANA, 559, 81)
    assert post(with_favourites(ANA, club=81)).json()["fan_team_id"] == 81
    assert post(with_favourites(ANA, club=57)).json()["fan_team_id"] == 559
    assert post(ANA).json()["fan_team_id"] == 559


def test_national_teams_use_national_follows(db):
    url = "/api/v1/comments/matches/8"
    db.tables["follows"] = [*follow(ANA, 773, kind="national_team"), *follow(ANA, 760)]  # a club can share the number
    assert post(ANA, url=url).json()["fan_team_id"] == 773
    assert post(with_favourites(ANA, national_team=760, club=773), url=url).json()["fan_team_id"] == 760


def test_the_tag_is_fixed_when_posted(db):
    db.tables["follows"] = follow(ANA, 81)
    comment_id = post().json()["id"]
    db.tables["follows"] = follow(ANA, 559)
    assert as_user(ANA).patch(f"/api/v1/comments/{comment_id}", json={"body": "Edited"}).json()["fan_team_id"] == 81


# -- reading -------------------------------------------------------------------------------
def seed(db, *likes, match_id=7, user=BEN):
    rows = db.tables.setdefault("match_comments", [])
    for n in likes:
        rows.append({"id": len(rows) + 1, "external_match_id": match_id, "user_id": user["id"], "body": f"c{len(rows) + 1}",
                     "author_name": "Ben", "author_avatar": None, "fan_team_id": None, "like_count": n,
                     "created_at": "2026-12-24T10:00:00+00:00", "edited_at": None})  # fmt: skip


def ids(rows):
    return [r["id"] for r in rows]


def test_newest_and_most_liked_with_the_top_two_and_the_total(db):
    seed(db, 1, 5, 0, 5, 2)
    seed(db, 99, match_id=8)
    client = as_user(ANA)
    newest = client.get(URL, params={"limit": 3}).json()
    assert ids(newest["comments"]) == [5, 4, 3] and ids(newest["top"]) == [4, 2] and newest["total"] == 5
    liked = client.get(URL, params={"sort": "liked"}).json()
    assert ids(liked["comments"]) == [4, 2, 5, 1, 3] and ids(liked["top"]) == [4, 2] and liked["total"] == 5
    assert db.loop_calls == 0


def test_a_match_without_comments(db):
    assert as_user(ANA).get(URL).json() == {"top": [], "comments": [], "total": 0}


def test_reading_marks_your_own_and_hides_user_ids(db):
    post(ANA)
    post(BEN, body="Sevilla!")
    resp = as_user(ANA).get(URL)
    assert [(c["body"], c["is_mine"]) for c in resp.json()["comments"]] == [("Sevilla!", False), ("Visca!", True)]
    assert "user_id" not in resp.text and BEN["id"] not in resp.text and "@x.io" not in resp.text


@pytest.mark.parametrize("params", [{"sort": "oldest"}, {"limit": 0}, {"limit": 201}])
def test_bad_parameters_are_refused(db, params):
    assert as_user(ANA).get(URL, params=params).status_code == 422


# -- editing and deleting ------------------------------------------------------------------
def test_you_can_edit_your_own_comment(db):
    comment_id = post().json()["id"]
    body = as_user(ANA).patch(f"/api/v1/comments/{comment_id}", json={"body": " Visca Barça! "}).json()
    assert body["body"] == "Visca Barça!" and body["edited_at"] and body["is_mine"]


def test_you_can_delete_your_own_comment(db):
    comment_id = post().json()["id"]
    assert as_user(ANA).delete(f"/api/v1/comments/{comment_id}").status_code == 204
    assert db.tables["match_comments"] == []
    assert as_user(ANA).delete(f"/api/v1/comments/{comment_id}").status_code == 404


@pytest.mark.parametrize("other", [BEN, {**BEN, "app_metadata": {"role": "admin"}}])  # removal by admins has its own route
def test_nobody_else_can_edit_or_delete_it(db, other):
    comment_id = post().json()["id"]
    client = as_user(other)
    assert client.patch(f"/api/v1/comments/{comment_id}", json={"body": "Hacked"}).status_code == 404
    assert client.delete(f"/api/v1/comments/{comment_id}").status_code == 404
    assert [r["body"] for r in db.tables["match_comments"]] == ["Visca!"]


# -- access and failures -------------------------------------------------------------------
CALLS = [("get", URL, None), ("post", URL, {"body": "Hi"}), ("patch", "/api/v1/comments/1", {"body": "Hi"}), ("delete", "/api/v1/comments/1", None)]


@pytest.mark.parametrize("method,path,body", CALLS)
def test_everything_needs_sign_in(method, path, body):
    assert TestClient(app).request(method, path, json=body).status_code == 401


@pytest.mark.parametrize("method,path,body", CALLS)
def test_a_database_failure_gives_a_friendly_message(db, method, path, body):
    db.fail = 'relation "public.match_comments" does not exist'
    resp = as_user(ANA).request(method, path, json=body)
    assert resp.status_code == 503
    assert resp.json()["detail"] == "Comments aren't available right now. Please try again in a moment."
