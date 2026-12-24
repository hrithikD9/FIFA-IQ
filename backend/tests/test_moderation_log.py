"""The moderation log: what is logged, when it isn't, and who can read it."""

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routers import admin as admin_router
from app.services import moderation, profiles
from tests.test_comments import ADMIN, ANA, BEN, CAM, CommentsQuery, as_user, database_error, db, flag, post  # noqa: F401 (db is a fixture)

LOG = "/api/v1/admin/moderation-log"
COMMENTS = "/api/v1/admin/comments"


@pytest.fixture(autouse=True)
def accounts(monkeypatch):
    """The accounts in Supabase Auth."""
    users = [ANA, BEN, CAM, ADMIN]
    monkeypatch.setattr(admin_router, "_list_all_users", lambda: users)
    return users


def log(db):
    return db.tables.get("moderation_log", [])


def entries():
    resp = as_user(ADMIN).get(LOG)
    assert resp.status_code == 200
    return resp.json()["entries"]


def break_changes(monkeypatch, table, error):
    """Deleting from this table fails."""
    real = CommentsQuery.execute

    def execute(self):
        if self.name == table and self.op == "delete":
            raise error
        return real(self)

    monkeypatch.setattr(CommentsQuery, "execute", execute)


def test_removing_and_keeping_are_logged(db):
    bad, fine = post(ANA, body="Bad").json()["id"], post(BEN, body="Fine").json()["id"]
    answer = as_user(CAM).post("/api/v1/comments/matches/7", json={"body": "Answer", "reply_to": fine}).json()["id"]
    for i in (fine, answer):
        flag(ANA, i)
    client = as_user(ADMIN)
    for path in (f"{bad}", f"{fine}/reports", f"{answer}/reports", f"{answer}"):
        assert client.delete(f"{COMMENTS}/{path}").status_code == 204
    found = entries()
    assert [(e["action"], e["target"]["name"], e["comment_text"]) for e in found] == [
        ("remove_reply", "Cam", "Answer"),
        ("keep_reply", "Cam", "Answer"),
        ("keep_comment", "Ben", "Fine"),
        ("remove_comment", "Ana", "Bad"),
    ]
    assert found[-1]["actor"] == {"name": None, "email": ADMIN["email"]}
    assert found[-1]["target"] == {"name": "Ana", "email": ANA["email"]}
    assert found[-1]["external_match_id"] == 7 and found[-1]["created_at"]
    assert (log(db)[0]["actor_id"], log(db)[0]["target_user_id"], log(db)[0]["comment_id"]) == (ADMIN["id"], ANA["id"], bad)
    assert not any(u["id"] in as_user(ADMIN).get(LOG).text for u in (ANA, BEN, CAM, ADMIN))
    assert db.loop_calls == 0


def test_nothing_done_nothing_logged(db):
    fine = post(ANA).json()["id"]
    client = as_user(ADMIN)
    assert client.delete(f"{COMMENTS}/999").status_code == 404
    assert client.delete(f"{COMMENTS}/999/reports").status_code == 204
    assert client.delete(f"{COMMENTS}/{fine}/reports").status_code == 204  # it has no reports
    assert log(db) == []


def test_two_admins_removing_the_same_comment_give_one_entry(db, monkeypatch):
    bad = post(ANA).json()["id"]
    real = moderation.logged

    def beaten(moderator_id, action, comment, act):
        """Someone else removes it between finding it and removing it."""
        monkeypatch.setattr(moderation, "logged", real)
        assert as_user(ADMIN).delete(f"{COMMENTS}/{bad}").status_code == 204
        return real(moderator_id, action, comment, act)

    monkeypatch.setattr(moderation, "logged", beaten)
    assert as_user(ADMIN).delete(f"{COMMENTS}/{bad}").status_code == 404
    assert len(log(db)) == 1


@pytest.mark.parametrize("path,table", [("", "match_comments"), ("/reports", "comment_reports")])
def test_a_refused_change_leaves_no_entry(db, monkeypatch, path, table):
    bad = post(ANA).json()["id"]
    flag(BEN, bad)
    break_changes(monkeypatch, table, database_error("57014", "canceling statement due to statement timeout"))
    assert as_user(ADMIN).delete(f"{COMMENTS}/{bad}{path}").status_code == 503
    assert log(db) == [] and len(db.tables["match_comments"]) == len(db.tables["comment_reports"]) == 1


def test_after_a_lost_connection_the_entry_stays(db, monkeypatch):
    bad = post(ANA).json()["id"]
    break_changes(monkeypatch, "match_comments", httpx.RemoteProtocolError("Server disconnected"))
    assert as_user(ADMIN).delete(f"{COMMENTS}/{bad}").status_code == 503
    assert [e["action"] for e in log(db)] == ["remove_comment"]


def test_without_the_log_nothing_is_removed(db, monkeypatch):
    bad = post(ANA).json()["id"]
    real = CommentsQuery.execute

    def execute(self):
        if self.name == "moderation_log":
            raise database_error("PGRST205", "Could not find the table 'public.moderation_log' in the schema cache")
        return real(self)

    monkeypatch.setattr(CommentsQuery, "execute", execute)
    client = as_user(ADMIN)
    for resp in (client.delete(f"{COMMENTS}/{bad}"), client.get(LOG)):
        assert resp.status_code == 503 and "supabase_moderation_log.sql" in resp.json()["detail"]
    assert len(db.tables["match_comments"]) == 1


def test_a_deleted_account_has_no_name(db, accounts):
    bad = post(ANA).json()["id"]
    as_user(ADMIN).delete(f"{COMMENTS}/{bad}")
    accounts.remove(ANA)
    log(db)[0].update(target_user_id=None, comment_text=None)  # what the database does
    (entry,) = entries()
    assert (entry["target"], entry["comment_text"], entry["actor"]["email"]) == (None, None, ADMIN["email"])


def test_the_log_is_the_latest_200(db, monkeypatch):
    assert entries() == []
    monkeypatch.setattr(moderation, "LATEST", 2)
    for body in ("One", "Two", "Three"):
        bad = post(ANA, body=body).json()["id"]
        as_user(ADMIN).delete(f"{COMMENTS}/{bad}")
    assert [e["comment_text"] for e in entries()] == ["Three", "Two"]


def test_only_admins_read_the_log(db, monkeypatch):
    assert TestClient(app).get(LOG).status_code == 401
    fake_admin = {**BEN, "user_metadata": {"role": "admin", "is_admin": True}}
    assert as_user(fake_admin).get(LOG).status_code == 403
    monkeypatch.setattr(profiles, "can_moderate", lambda user: True)  # someone who only moderates
    assert as_user(BEN).get(LOG).status_code == 403
