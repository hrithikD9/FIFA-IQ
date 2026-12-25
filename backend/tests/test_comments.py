"""Match comments: read, post, edit, delete, the word filter, the rate limits, names, fan tags,
the author's club, likes, reports and removal by admins."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.routers import comments as comments_router
from app.services import account_notices, comments, like_notifications, moderation, notifier, profiles, reply_notifications, roles
from app.services.providers import ProviderNotFound, ProviderRateLimited
from tests.fake_supabase import FakeQuery, FakeSupabase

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


def database_error(code, message):
    return APIError({"code": code, "message": message, "hint": None, "details": None})  # as supabase-py raises it


class CommentsQuery(FakeQuery):
    """What supabase_match_comments.sql does itself: foreign keys, no like on your own comment,
    like counts, and removing a deleted comment's likes and reports. And hiding a comment at its
    third report until all are cleared (supabase_comment_moderation.sql). And replies: one level,
    on the same match, counted (also hidden ones), and deleted with their comment (supabase_comment_replies.sql)."""

    def execute(self):
        rows = self.db.tables.setdefault("match_comments", [])
        if self.op == "upsert" and self.name in ("comment_likes", "comment_reports") and not self.db.fail:
            for new in self.payload:
                comment = next((c for c in rows if c["id"] == new["comment_id"]), None)
                if comment and comment["user_id"] == new.get("user_id"):
                    raise database_error("P0001", "own comment: users cannot like their own comment")
                if comment is None:
                    raise database_error("23503", "violates foreign key constraint")
        if self.op == "insert" and self.name == "match_comments" and not self.db.fail:
            for new in self.payload:
                self._check_reply(new, {c["id"]: c for c in rows})
        result = super().execute()
        if self.op == "delete" and self.name == "match_comments":
            gone = {r["id"] for r in result.data}
            self.db.tables["match_comments"] = [c for c in self.db.tables["match_comments"] if c.get("parent_id") not in gone]
            for c in self.db.tables["match_comments"]:
                if c.get("reply_to_id") in gone:
                    c["reply_to_id"] = None
        if self.op in ("upsert", "delete"):
            left = {c["id"] for c in self.db.tables["match_comments"]}
            for table in ("comment_likes", "comment_reports"):
                self.db.tables[table] = [r for r in self.db.tables.get(table, []) if r["comment_id"] in left]
            if self.name == "comment_likes":
                for c in rows:
                    c["like_count"] = sum(r["comment_id"] == c["id"] for r in self.db.tables["comment_likes"])
            if self.name == "comment_reports":
                for c in rows:
                    n = sum(r["comment_id"] == c["id"] for r in self.db.tables["comment_reports"])
                    c["hidden_at"] = None if n == 0 else c.get("hidden_at") or ("2026-12-24T12:00:00+00:00" if n >= 3 else None)
        if self.op != "select":
            for c in self.db.tables["match_comments"]:
                c["reply_count"] = sum(r.get("parent_id") == c["id"] for r in self.db.tables["match_comments"])
        return result

    @staticmethod
    def _check_reply(new, comments):
        for column in ("parent_id", "reply_to_id"):
            if new.get(column) is not None and new[column] not in comments:
                raise database_error("23503", "violates foreign key constraint")
        parent, answered = comments.get(new.get("parent_id")), comments.get(new.get("reply_to_id"))
        if parent and (parent["parent_id"] or parent["external_match_id"] != new["external_match_id"]):
            raise database_error("P0001", "the parent must be a top-level comment on the same match")
        if answered and (not parent or answered["parent_id"] != parent["id"]):
            raise database_error("P0001", "reply_to_id must be a reply to the same comment")


class CommentsDatabase(FakeSupabase):
    def table(self, name):
        return CommentsQuery(self, name)


@pytest.fixture
def db(monkeypatch):
    fake = CommentsDatabase()
    for module in (comments, profiles, like_notifications, reply_notifications, account_notices, notifier, moderation, roles):
        monkeypatch.setattr(module, "supabase", fake)
    for router in (comments_router, admin_router):
        monkeypatch.setattr(router, "get_football_service", lambda: Football())
    monkeypatch.setattr(comments_router, "post_limiter", RateLimiter(1000, 10))  # the real one has its own tests
    for limiter in ("edit_limiter", "like_limiter", "report_limiter"):
        monkeypatch.setattr(comments_router, limiter, RateLimiter(1000, 60))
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
    for extra in ({"author_name": "Messi"}, {"fan_team_id": 81}, {"author_club_id": 81}, {"like_count": 99}, {"user_id": BEN["id"]}):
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
    assert not db.tables.get("match_comments")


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
    for limiter in (comments_router.edit_limiter, comments_router.like_limiter, comments_router.report_limiter):
        assert (limiter.limit, limiter.window_seconds) == (30, 60)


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


# -- the author's club ---------------------------------------------------------------------
def test_comments_and_replies_carry_the_authors_favourite_club(db):
    parent = post(with_favourites(ANA, club=57)).json()  # also a club that isn't playing
    reply = as_user(with_favourites(BEN, club=81)).post(URL, json={"body": "No", "reply_to": parent["id"]}).json()
    assert (parent["author_club_id"], reply["author_club_id"]) == (57, 81)
    page = as_user(BEN).get(URL).json()
    replies = as_user(ANA).get(f"/api/v1/comments/{parent['id']}/replies").json()
    assert [c["author_club_id"] for c in page["comments"] + page["top"]] == [57] * len(page["comments"] + page["top"])
    assert [r["author_club_id"] for r in replies["replies"]] == [81]


def test_followed_clubs_and_the_national_team_stay_private(db):
    db.tables["follows"] = follow(ANA, 81)
    comment = post(with_favourites(ANA, national_team=760)).json()
    assert (comment["author_club_id"], comment["fan_team_id"]) == (None, 81)


def test_only_the_clubs_id_is_taken_from_the_account(db):
    user = with_favourites(ANA, club=81)
    user["user_metadata"]["favorites"]["club"] |= {"name": "Evil FC", "crest": "https://evil.example/x.png"}
    resp = post(user)
    assert resp.json()["author_club_id"] == 81 and "vil" not in resp.text
    assert "vil" not in str(db.tables["match_comments"])


BROKEN = ["x", ["x"], {"club": "x"}, {"club": [81]}] + [
    {"club": {"id": i}} for i in ("81", "https://evil.example/x.png", True, 81.5, 0, -1, 2**63, {"id": 81}, None)
]


@pytest.mark.parametrize("favorites", BROKEN)
def test_a_broken_favourite_is_no_club(db, favorites):
    resp = post({**ANA, "user_metadata": {"full_name": "Ana", "favorites": favorites}})
    assert resp.status_code == 201 and resp.json()["author_club_id"] is None


def with_account(db, user):
    """Supabase Auth has this as Ana's account."""
    db.auth = SimpleNamespace(admin=SimpleNamespace(get_user_by_id=lambda uid: SimpleNamespace(user=SimpleNamespace(model_dump=lambda: {ANA["id"]: user}[uid]))))


def clubs(db):
    return [c["author_club_id"] for c in db.tables["match_comments"]]


def test_a_changed_club_shows_on_your_earlier_comments_only(db, monkeypatch):
    forgotten = []
    monkeypatch.setattr(comments_router, "forget_user", forgotten.append)
    old = with_favourites(ANA, club=57)
    first = post(old).json()["id"]
    post(with_favourites(BEN, club=57))
    as_user(old).post(URL, json={"body": "Me again", "reply_to": first})
    db.tables["match_comments"].append({**db.tables["match_comments"][0], "id": 99, "external_match_id": 8, "reply_count": 0, "author_club_id": None})
    before = [{**c, "author_club_id": None} for c in db.tables["match_comments"]]

    with_account(db, with_favourites(ANA, club=81))  # `old` is what the backend still remembers
    resp = as_user(old).put("/api/v1/comments/my-club")
    assert (resp.status_code, resp.content) == (204, b"")
    assert clubs(db) == [81, 57, 81, 81]
    assert forgotten == [ANA["id"]]  # the next comment has the new club too
    assert [{**c, "author_club_id": None} for c in db.tables["match_comments"]] == before  # nothing else, and not an edit

    with_account(db, ANA)
    assert as_user(old).put("/api/v1/comments/my-club").status_code == 204
    assert clubs(db) == [None, 57, None, None]


def test_the_club_cannot_be_sent(db):
    post()
    with_account(db, with_favourites(ANA, club=81))
    assert as_user(ANA).put("/api/v1/comments/my-club?club=57", json={"author_club_id": 57, "id": 57}).status_code == 204
    assert clubs(db) == [81]


def test_club_changes_are_limited(db, monkeypatch):
    with_account(db, ANA)
    monkeypatch.setattr(comments_router, "edit_limiter", RateLimiter(1, 60))
    assert [as_user(ANA).put("/api/v1/comments/my-club").status_code for _ in range(2)] == [204, 429]


# -- reading -------------------------------------------------------------------------------
def seed(db, *likes, match_id=7, user=BEN):
    rows = db.tables.setdefault("match_comments", [])
    for n in likes:
        rows.append({"id": len(rows) + 1, "external_match_id": match_id, "user_id": user["id"], "body": f"c{len(rows) + 1}",
                     "author_name": "Ben", "author_avatar": None, "author_club_id": None, "fan_team_id": None, "like_count": n, "reply_count": 0,
                     "created_at": "2026-12-24T10:00:00+00:00", "edited_at": None, "hidden_at": None})  # fmt: skip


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
    assert as_user(ANA).get(URL).json() == {"top": [], "comments": [], "total": 0, "can_moderate": False, "muted_until": None}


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


# -- likes ---------------------------------------------------------------------------------
CAM = {"id": "u3-cccc", "email": "cam@x.io", "user_metadata": {"full_name": "Cam"}, "app_metadata": {}}


def like(user, comment_id, method="PUT"):
    return as_user(user).request(method, f"/api/v1/comments/{comment_id}/like")


def test_like_and_unlike(db):
    comment_id = post(ANA).json()["id"]
    assert like(BEN, comment_id).json() == {"id": comment_id, "like_count": 1, "liked_by_me": True}
    assert like(CAM, comment_id).json()["like_count"] == 2
    again = like(BEN, comment_id)
    assert again.status_code == 200 and again.json()["like_count"] == 2  # one like per user
    assert like(BEN, comment_id, "DELETE").json() == {"id": comment_id, "like_count": 1, "liked_by_me": False}
    assert like(BEN, comment_id, "DELETE").json()["like_count"] == 1
    assert [r["user_id"] for r in db.tables["comment_likes"]] == [CAM["id"]]
    assert db.loop_calls == 0


def test_liking_your_own_comment_is_refused_kindly(db):
    comment_id = post(ANA).json()["id"]
    resp = like(ANA, comment_id)
    assert resp.status_code == 403 and resp.json()["detail"] == "You can't like your own comment."
    assert as_user(ANA).get(URL).json()["comments"][0]["like_count"] == 0


def test_the_list_says_what_you_liked(db):
    first, second = post(ANA).json()["id"], post(ANA, body="Two").json()["id"]
    assert post(ANA, body="Three").json()["liked_by_me"] is False
    like(BEN, first)
    like(CAM, second)
    body = as_user(BEN).get(URL).json()
    assert {c["id"]: c["liked_by_me"] for c in body["comments"]} == {first: True, second: False, second + 1: False}
    assert {c["id"]: c["liked_by_me"] for c in body["top"]} == {first: True, second: False}
    assert not any(c["liked_by_me"] for c in as_user(ANA).get(URL).json()["comments"])


def test_a_like_outside_the_page_still_shows_in_the_top_two(db):
    first = post(ANA).json()["id"]
    like(BEN, first)
    for n in range(3):
        post(ANA, body=f"Later {n}")
    body = as_user(BEN).get(URL, params={"limit": 1}).json()
    assert first not in ids(body["comments"]) and body["top"][0]["id"] == first and body["top"][0]["liked_by_me"]


# -- reports -------------------------------------------------------------------------------
def flag(user, comment_id):
    return as_user(user).post(f"/api/v1/comments/{comment_id}/report")


def test_report_once_per_user(db):
    comment_id = post(ANA).json()["id"]
    assert [flag(u, comment_id).status_code for u in (BEN, BEN, CAM)] == [204, 204, 204]
    assert [r["reporter_id"] for r in db.tables["comment_reports"]] == [BEN["id"], CAM["id"]]
    assert "report" not in as_user(ANA).get(URL).text  # the author isn't told


@pytest.mark.parametrize("method,path", [("PUT", "like"), ("DELETE", "like"), ("POST", "report")])
def test_a_comment_that_is_gone(db, method, path):
    resp = as_user(BEN).request(method, f"/api/v1/comments/99/{path}")
    assert resp.status_code == 404 and resp.json()["detail"] == "That comment is no longer there."


def test_likes_and_reports_are_limited_per_user(db, monkeypatch):
    comment_id = post(ANA).json()["id"]
    monkeypatch.setattr(comments_router, "like_limiter", RateLimiter(2, 60))
    monkeypatch.setattr(comments_router, "report_limiter", RateLimiter(1, 60))
    assert [like(BEN, comment_id, m).status_code for m in ("PUT", "DELETE", "PUT")] == [200, 200, 429]
    assert [flag(BEN, comment_id).status_code for _ in range(2)] == [204, 429]
    assert like(CAM, comment_id).status_code == 200 and flag(CAM, comment_id).status_code == 204


# -- admins --------------------------------------------------------------------------------
ADMIN = {"id": "u9-admin", "email": "admin@x.io", "user_metadata": {}, "app_metadata": {"role": "admin"}}
REPORTED = "/api/v1/admin/comments/reported"


def test_admins_see_reported_comments(db):
    one, two, quiet = (post(ANA, body=b).json()["id"] for b in ("One", "Two", "Fine"))
    flag(BEN, one)
    for user in (BEN, CAM):
        flag(user, two)
    resp = as_user(ADMIN).get(REPORTED)
    rows = resp.json()["comments"]
    assert [(r["id"], r["body"], r["reports"], r["external_match_id"], r["author_name"]) for r in rows] == [
        (two, "Two", 2, 7, "Ana"), (one, "One", 1, 7, "Ana")]  # fmt: skip
    assert all(r["last_reported_at"] for r in rows) and quiet not in ids(rows)
    assert not any(u["id"] in resp.text for u in (ANA, BEN, CAM))  # neither the author's nor the reporters' ids


def test_equally_reported_comments_come_latest_first(db):
    one, two = (post(ANA, body=b).json()["id"] for b in ("One", "Two"))
    flag(BEN, two)
    flag(BEN, one)
    assert ids(as_user(ADMIN).get(REPORTED).json()["comments"]) == [one, two]


def test_no_reports(db):
    assert as_user(ADMIN).get(REPORTED).json() == {"comments": []}


def test_admins_can_remove_any_comment(db):
    bad, good = post(ANA, body="Bad").json()["id"], post(BEN, body="Good").json()["id"]
    like(BEN, bad)
    flag(BEN, bad)
    client = as_user(ADMIN)
    assert client.delete(f"/api/v1/admin/comments/{bad}").status_code == 204
    assert ids(db.tables["match_comments"]) == [good]
    assert client.get(REPORTED).json() == {"comments": []}
    assert client.delete(f"/api/v1/admin/comments/{bad}").status_code == 404


def test_admins_can_keep_a_comment_and_clear_its_reports(db):
    one, two = (post(ANA, body=b).json()["id"] for b in ("One", "Two"))
    flag(BEN, one)
    flag(BEN, two)
    client = as_user(ADMIN)
    assert client.delete(f"/api/v1/admin/comments/{one}/reports").status_code == 204
    assert ids(client.get(REPORTED).json()["comments"]) == [two]
    assert len(db.tables["match_comments"]) == 2
    assert flag(BEN, one).status_code == 204  # it can be reported again
    assert len(db.tables["comment_reports"]) == 2


# -- hidden at the third report ------------------------------------------------------------
DEV = {"id": "u4-dddd", "email": "dev@x.io", "user_metadata": {"full_name": "Dev"}, "app_metadata": {}}


def hide(comment_id):
    for user in (BEN, CAM, DEV):
        assert flag(user, comment_id).status_code == 204


def listed(user, **params):
    return as_user(user).get(URL, params=params).json()


def test_the_third_report_hides_a_comment_from_everyone_but_its_author_and_admins(db):
    bad, good = post(ANA, body="Bad").json()["id"], post(BEN, body="Good").json()["id"]
    flag(BEN, bad)
    flag(CAM, bad)
    assert ids(listed(DEV)["comments"]) == [good, bad]
    flag(DEV, bad)
    for sort in ("newest", "liked"):
        body = listed(DEV, sort=sort)
        assert ids(body["comments"]) == ids(body["top"]) == [good] and body["total"] == 1
    for user in (ANA, ADMIN):
        body = listed(user)
        assert ids(body["comments"]) == [good, bad] and body["total"] == 2


def test_admins_see_the_mark_and_the_author_is_not_told(db):
    bad, good = post(ANA, body="Bad").json()["id"], post(BEN, body="Good").json()["id"]
    hide(bad)
    body = listed(ADMIN)
    for part in ("top", "comments"):
        assert {c["id"]: c["hidden_reports"] for c in body[part]} == {bad: 3, good: None}
    for text in (as_user(ANA).get(URL).text, as_user(BEN).get(URL).text):
        assert "hidden" not in text and "report" not in text


@pytest.mark.parametrize("method,path", [("PUT", "like"), ("DELETE", "like"), ("POST", "report")])
def test_nobody_can_like_or_report_a_comment_they_cant_see(db, method, path):
    bad = post(ANA, body="Bad").json()["id"]
    like(BEN, bad)
    hide(bad)
    before = {t: list(db.tables[t]) for t in ("comment_likes", "comment_reports")}
    resp = as_user(BEN).request(method, f"/api/v1/comments/{bad}/{path}")
    assert resp.status_code == 404 and resp.json()["detail"] == "That comment is no longer there."
    assert {t: db.tables[t] for t in before} == before and db.loop_calls == 0
    # Moderators can: they see it. Its author gets the same answers as for a comment that isn't hidden.
    good = post(ANA, body="Good").json()["id"]
    assert as_user(ADMIN).request(method, f"/api/v1/comments/{bad}/{path}").status_code in (200, 204)
    of_author = [as_user(ANA).request(method, f"/api/v1/comments/{i}/{path}") for i in (bad, good)]
    assert of_author[0].status_code == of_author[1].status_code != 404


def test_clearing_the_reports_shows_it_again(db):
    bad = post(ANA, body="Bad").json()["id"]
    hide(bad)
    assert ids(listed(BEN)["comments"]) == []
    assert as_user(ADMIN).delete(f"/api/v1/admin/comments/{bad}/reports").status_code == 204
    assert ids(listed(BEN)["comments"]) == [bad]
    assert listed(ADMIN)["comments"][0]["hidden_reports"] is None


def test_the_panel_lists_hidden_ones_first_then_the_latest_reported(db):
    one, two, three, four = (post(ANA, body=b).json()["id"] for b in ("1", "2", "3", "4"))
    hide(two)
    hide(one)
    flag(BEN, four)
    flag(BEN, three)
    flag(CAM, four)
    rows = as_user(ADMIN).get(REPORTED).json()["comments"]
    assert [(r["id"], r["hidden"], r["reports"]) for r in rows] == [(one, True, 3), (two, True, 3), (four, False, 2), (three, False, 1)]
    assert all(r["first_reported_at"] < r["last_reported_at"] for r in rows[:3])
    assert rows[3]["first_reported_at"] == rows[3]["last_reported_at"]


def test_hidden_ones_are_never_cut_off_the_list(db, monkeypatch):
    monkeypatch.setattr(comments, "MAX_REPORTED", 2)
    old, *others = (post(ANA, body=b).json()["id"] for b in ("Old", "2", "3"))
    hide(old)
    for i in others:
        flag(BEN, i)
    assert ids(as_user(ADMIN).get(REPORTED).json()["comments"]) == [old, others[-1]]


def test_the_panel_names_the_match(db, monkeypatch):
    known, unknown = post(ANA).json()["id"], post(ANA, url=URL.replace("7", "9")).json()["id"]  # 9: a team isn't known yet
    flag(BEN, known)
    flag(BEN, unknown)
    names = {r["id"]: r["match"] for r in as_user(ADMIN).get(REPORTED).json()["comments"]}
    assert names == {known: {"home": "FC Barcelona", "away": "Sevilla FC"}, unknown: None}

    class Busy:
        async def match(self, _):
            raise ProviderRateLimited("busy")

    monkeypatch.setattr(admin_router, "get_football_service", lambda: Busy())
    resp = as_user(ADMIN).get(REPORTED)
    assert resp.status_code == 200 and [r["match"] for r in resp.json()["comments"]] == [None, None]
    assert db.loop_calls == 0


def test_one_helper_decides_who_moderates(db, monkeypatch):
    bad = post(ANA, body="Bad").json()["id"]
    hide(bad)
    monkeypatch.setattr(profiles, "can_moderate", lambda user: user["id"] == BEN["id"])
    assert listed(BEN)["comments"][0]["hidden_reports"] == 3
    assert listed(ADMIN)["comments"] == []
    assert [as_user(u).get(REPORTED).status_code for u in (BEN, ADMIN)] == [200, 403]
    assert as_user(BEN).delete(f"/api/v1/admin/comments/{bad}/reports").status_code == 204
    assert as_user(BEN).delete(f"/api/v1/admin/comments/{bad}").status_code == 204
    assert as_user(BEN).get("/api/v1/admin/users").status_code == 403  # nothing else on the admin side


# -- API docs ------------------------------------------------------------------------------
def test_the_api_docs_list_the_refusals():
    paths = app.openapi()["paths"]
    comment = "/api/v1/comments/{comment_id}"
    limited = [("/api/v1/comments/matches/{match_id}", "post"), (comment, "patch"), (f"{comment}/like", "put"),
               (f"{comment}/like", "delete"), (f"{comment}/report", "post"), ("/api/v1/comments/my-club", "put")]  # fmt: skip
    for path, method in limited:
        assert "429" in paths[path][method]["responses"], (path, method)
    for path, method in limited[:2]:
        assert "blocked word" in paths[path][method]["responses"]["422"]["description"]
    assert "403" in paths[f"{comment}/like"]["put"]["responses"]


# -- access and failures -------------------------------------------------------------------
CALLS = [
    ("get", URL, None),
    ("get", "/api/v1/comments/1/replies", None),
    ("post", URL, {"body": "Hi"}),
    ("post", URL, {"body": "Hi", "reply_to": 1}),
    ("patch", "/api/v1/comments/1", {"body": "Hi"}),
    ("delete", "/api/v1/comments/1", None),
    ("put", "/api/v1/comments/my-club", None),
    ("put", "/api/v1/comments/1/like", None),
    ("delete", "/api/v1/comments/1/like", None),
    ("post", "/api/v1/comments/1/report", None),
]
ADMIN_CALLS = [
    ("get", "/api/v1/admin/comments/reported"),
    ("delete", "/api/v1/admin/comments/1"),
    ("delete", "/api/v1/admin/comments/1/reports"),
]


@pytest.mark.parametrize("method,path,body", CALLS)
def test_everything_needs_sign_in(method, path, body):
    assert TestClient(app).request(method, path, json=body).status_code == 401


@pytest.mark.parametrize("method,path,body", CALLS)
def test_a_database_failure_gives_a_friendly_message(db, method, path, body):
    with_account(db, ANA)
    db.fail = 'relation "public.match_comments" does not exist'
    resp = as_user(ANA).request(method, path, json=body)
    assert resp.status_code == 503
    assert resp.json()["detail"] == "Comments aren't available right now. Please try again in a moment."


@pytest.mark.parametrize("method,path", ADMIN_CALLS)
def test_admin_routes_are_for_admins_only(db, method, path):
    seed(db, 0)
    assert TestClient(app).request(method, path).status_code == 401
    # user_metadata can be edited by its owner, so it never makes anyone an admin.
    fake_admin = {**BEN, "user_metadata": {"role": "admin", "is_admin": True}}
    assert as_user(fake_admin).request(method, path).status_code == 403
    assert len(db.tables["match_comments"]) == 1


@pytest.mark.parametrize("method,path", ADMIN_CALLS)
def test_admins_are_told_which_migration_is_missing(db, method, path):
    db.fail = "down"
    resp = as_user(ADMIN).request(method, path)
    assert resp.status_code == 503 and "supabase_match_comments.sql" in resp.json()["detail"] and "supabase_comment_moderation.sql" in resp.json()["detail"]
