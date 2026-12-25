"""A comment's author is told about likes: the text, grouping, no repeats, the setting, and failures."""

import pytest

from app.routers import comments as comments_router
from app.routers import notifications as notifications_router
from app.services import like_notifications
from app.services.providers import ProviderRateLimited
from tests.test_comments import ANA, BEN, CAM, URL, as_user, db, like, post  # noqa: F401 (db is a fixture)

DEV = {"id": "u4-dddd", "email": "dev@x.io", "user_metadata": {"full_name": "Dev"}, "app_metadata": {}}
ON = " on FC Barcelona vs Sevilla FC"


@pytest.fixture(autouse=True)
def bell(db, monkeypatch):
    monkeypatch.setattr(notifications_router, "supabase", db)


def inbox(user=ANA):
    return as_user(user).get("/api/v1/notifications/").json()


def titles(user=ANA):
    return [n["title"] for n in inbox(user)["notifications"]]


def read_all(user=ANA):
    assert as_user(user).post("/api/v1/notifications/read", json={}).status_code == 200


def test_the_author_is_told_with_a_link_to_the_comment(db):
    comment_id = post(ANA).json()["id"]
    assert like(BEN, comment_id).json() == {"id": comment_id, "like_count": 1, "liked_by_me": True}
    body = inbox()
    assert body["unread"] == 1
    n = body["notifications"][0]
    assert (n["kind"], n["title"], n["link"]) == ("comment_like", f"Ben liked your comment{ON}", f"/results/7#comment-{comment_id}")
    assert titles(BEN) == []
    assert db.loop_calls == 0


def test_short_team_names_are_used(db, monkeypatch):
    class Football:
        async def match(self, _):
            return {"id": 7, "home_team": {"name": "FC Barcelona", "short_name": "Barça"},
                    "away_team": {"name": "Real Sociedad de Fútbol", "short_name": "Real Sociedad"}}  # fmt: skip

    comment_id = post(ANA).json()["id"]
    monkeypatch.setattr(comments_router, "get_football_service", lambda: Football())
    like(BEN, comment_id)
    assert titles() == ["Ben liked your comment on Barça vs Real Sociedad"]


def test_more_likes_update_the_unread_notification(db):
    comment_id = post(ANA).json()["id"]
    like(BEN, comment_id)
    first = inbox()["notifications"][0]
    like(CAM, comment_id)
    assert titles() == [f"Cam and 1 other liked your comment{ON}"]
    like(DEV, comment_id)
    body = inbox()
    assert body["unread"] == 1 and [n["title"] for n in body["notifications"]] == [f"Dev and 2 others liked your comment{ON}"]
    assert (body["notifications"][0]["id"], body["notifications"][0]["link"]) == (first["id"], first["link"])


def test_after_reading_the_next_like_starts_a_new_one(db):
    comment_id = post(ANA).json()["id"]
    for liker in (BEN, CAM):
        like(liker, comment_id)
        read_all()
    like(DEV, comment_id)
    assert sorted(titles()) == [f"{name} liked your comment{ON}" for name in ("Ben", "Cam", "Dev")]
    assert inbox()["unread"] == 1


def test_a_deleted_notification_doesnt_stop_the_next(db):
    comment_id = post(ANA).json()["id"]
    like(BEN, comment_id)
    for liker, name in ((CAM, "Cam"), (DEV, "Dev")):
        as_user(ANA).delete(f"/api/v1/notifications/{inbox()['notifications'][0]['id']}")
        assert inbox() == {"notifications": [], "unread": 0}
        like(liker, comment_id)
        assert titles() == [f"{name} liked your comment{ON}"] and inbox()["unread"] == 1  # without those before


def test_unlike_and_like_again_doesnt_bring_a_deleted_one_back(db):
    comment_id = post(ANA).json()["id"]
    like(BEN, comment_id)
    as_user(ANA).delete(f"/api/v1/notifications/{inbox()['notifications'][0]['id']}")
    for method in ("DELETE", "PUT"):
        like(BEN, comment_id, method)
    assert titles() == []


def test_each_comment_has_its_own(db):
    first = post(ANA).json()["id"]
    db.tables["match_comments"].append({**db.tables["match_comments"][0], "id": first * 10 + 1})  # 1 and 11: ids that start alike
    like(BEN, first * 10 + 1)
    like(BEN, first)
    assert len(titles()) == 2 and inbox()["unread"] == 2


@pytest.mark.parametrize("read_first", [False, True])
def test_unlike_and_like_again_doesnt_notify_twice(db, read_first):
    comment_id = post(ANA).json()["id"]
    like(BEN, comment_id)
    if read_first:
        read_all()
    for method in ("DELETE", "PUT", "PUT"):
        assert like(BEN, comment_id, method).status_code == 200
    assert titles() == [f"Ben liked your comment{ON}"]
    assert inbox()["unread"] == (0 if read_first else 1)


def test_nothing_for_refused_likes(db):
    comment_id = post(ANA).json()["id"]
    assert like(ANA, comment_id).status_code == 403
    assert like(BEN, 99).status_code == 404
    assert not db.tables.get("notifications") and not db.tables.get("notifier_state")


def test_the_setting_turns_them_off_and_is_on_by_default(db):
    prefs = "/api/v1/notifications/preferences"
    assert as_user(ANA).get(prefs).json()["prefs"]["comment_like"] is True
    comment_id = post(ANA).json()["id"]
    like(BEN, comment_id)
    assert as_user(ANA).put(prefs, json={"prefs": {"comment_like": False}}).json()["prefs"]["comment_like"] is False
    like(CAM, comment_id)
    assert titles() == [f"Ben liked your comment{ON}"]  # neither added to nor a new one
    as_user(ANA).put(prefs, json={"prefs": {"comment_like": True}})
    like(DEV, comment_id)
    assert titles() == [f"Dev and 1 other liked your comment{ON}"]


@pytest.mark.parametrize("metadata", [{}, {"full_name": "FIFA-IQ model"}, {"full_name": "shit"}, {"full_name": 5}])
def test_the_name_follows_the_same_rules_as_on_comments(db, metadata):
    fan = {**BEN, "user_metadata": metadata}
    comment_id = post(ANA).json()["id"]
    shown = post(fan).json()["author_name"]
    like(fan, comment_id)
    assert shown == "Fan u2-b" and titles() == [f"{shown} liked your comment{ON}"]


def test_no_email_or_user_id_reaches_the_author(db):
    comment_id = post(ANA).json()["id"]
    like(BEN, comment_id)
    like(CAM, comment_id)
    row = str(db.tables["notifications"])  # the whole row: Realtime sends every column
    assert not any(secret in row for u in (BEN, CAM) for secret in (u["id"], u["email"]))


@pytest.mark.parametrize("match_id", [7, 9])  # football data is busy; a team isn't known yet
def test_without_the_team_names_it_still_arrives(db, monkeypatch, match_id):
    class Busy:
        async def match(self, _):
            raise ProviderRateLimited("busy")

    comment_id = post(ANA, url=URL.replace("7", str(match_id))).json()["id"]
    if match_id == 7:
        monkeypatch.setattr(comments_router, "get_football_service", lambda: Busy())
    like(BEN, comment_id)
    assert titles() == ["Ben liked your comment"]


def test_a_failure_never_breaks_the_like(db, monkeypatch):
    comment_id = post(ANA).json()["id"]

    class Down:
        def table(self, name):
            raise RuntimeError("no connection")

    monkeypatch.setattr(like_notifications, "supabase", Down())
    resp = like(BEN, comment_id)
    assert resp.status_code == 200 and resp.json()["like_count"] == 1
    assert titles() == []


def at_the_same_moment(db, monkeypatch, op, happens):
    """Run `happens` once, just before the first `op` on notifications."""
    pending, plain = [happens], db.table

    def table(name):
        query = plain(name)
        if name == "notifications":
            execute = query.execute

            def later():
                if query.op == op and pending:
                    pending.pop()()
                return execute()

            query.execute = later
        return query

    monkeypatch.setattr(db, "table", table)


def comment_row(db):
    return db.tables["match_comments"][0]


@pytest.mark.parametrize("op,likers", [("upsert", 2), ("update", 3)])
def test_two_likes_at_the_same_moment_are_both_counted(db, monkeypatch, op, likers):
    comment_id = post(ANA).json()["id"]
    if op == "update":
        like(BEN, comment_id)
    at_the_same_moment(db, monkeypatch, op, lambda: like_notifications._deliver(comment_row(db), "Dev", ON))
    like(CAM, comment_id)
    n = inbox()["notifications"]
    assert len(n) == 1 and n[0]["data"] == {"likers": likers}
    assert n[0]["title"] == f"Cam and {likers - 1} other{'s' if likers > 2 else ''} liked your comment{ON}"


def test_reading_it_at_the_same_moment_starts_a_new_one(db, monkeypatch):
    comment_id = post(ANA).json()["id"]
    like(BEN, comment_id)

    def read():
        db.tables["notifications"][0]["read_at"] = "2026-12-24T10:00:00+00:00"

    at_the_same_moment(db, monkeypatch, "update", read)
    like(CAM, comment_id)
    assert sorted(titles()) == [f"Ben liked your comment{ON}", f"Cam liked your comment{ON}"] and inbox()["unread"] == 1
