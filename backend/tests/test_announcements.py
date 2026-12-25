"""Announcements: who may send them, who gets them, the text, sending twice, the log, and failures."""

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routers import admin as admin_router
from app.routers import notifications as notifications_router
from app.services import announcements, moderation
from app.services.notifier import KINDS
from tests.fake_supabase import FakeQuery
from tests.test_comments import as_user, database_error, db  # noqa: F401 (db is a fixture)
from tests.test_mutes import OTHER_FAN_ID, OTHER_MOD_ID, people  # noqa: F401 (people is a fixture)
from tests.test_roles import ADMIN_ID, FAN_ID, LEGACY_ID, MOD_ID, OTHER_ADMIN_ID, accounts  # noqa: F401 (accounts is a fixture)

SEND = "/api/v1/admin/announcements"
LOG = "/api/v1/admin/moderation-log"
STAFF = {ADMIN_ID, OTHER_ADMIN_ID, LEGACY_ID, MOD_ID, OTHER_MOD_ID}
EVERYONE = STAFF | {FAN_ID, OTHER_FAN_ID}
TEXT = {"title": "Maintenance tonight", "message": "We are down from 23:00.\n\nBack at 23:30."}


@pytest.fixture(autouse=True)
def tables(people, db, monkeypatch):
    for module in (announcements, notifications_router):
        monkeypatch.setattr(module, "supabase", db)
    real = FakeQuery._new

    def new(self, row):  # the real created_at is now, which the repeat window looks at
        return real(self, {"created_at": datetime.now(timezone.utc).isoformat(), **row} if self.name == "moderation_log" else row)

    monkeypatch.setattr(FakeQuery, "_new", new)


def send(people, by=ADMIN_ID, audience="everyone", **changes):
    return as_user(people[by]).post(SEND, json={"audience": audience, **TEXT, **changes})


def notes(db):
    return db.tables.get("notifications", [])


def log(db):
    return db.tables.get("moderation_log", [])


def break_notifications(monkeypatch, error, after=False):
    """Sending fails, `after`: the rows were written, but the answer is lost."""
    real = FakeQuery.execute

    def execute(self):
        if self.name == "notifications":
            if after:
                real(self)
            raise error
        return real(self)

    monkeypatch.setattr(FakeQuery, "execute", execute)
    return lambda: monkeypatch.setattr(FakeQuery, "execute", real)


# -- who gets it ---------------------------------------------------------------------------
@pytest.mark.parametrize("audience,expected", [("everyone", EVERYONE), ("moderators", STAFF)])
def test_a_group(people, db, audience, expected):
    resp = send(people, audience=audience)
    assert (resp.status_code, resp.json()) == (201, {"people": len(expected), "already_sent": False})
    assert sorted(n["user_id"] for n in notes(db)) == sorted(expected)
    assert db.loop_calls == 0


def test_one_person(people, db):
    assert send(people, audience="user", user_id=FAN_ID).json() == {"people": 1, "already_sent": False}
    (n,) = as_user(people[FAN_ID]).get("/api/v1/notifications/").json()["notifications"]
    assert (n["kind"], n["title"], n["body"], n["data"], n["read_at"]) == ("announcement", TEXT["title"], TEXT["message"], {}, None)
    assert as_user(people[OTHER_FAN_ID]).get("/api/v1/notifications/").json()["notifications"] == []
    assert db.loop_calls == 0


def test_the_settings_cant_turn_it_off(people, db):
    assert "announcement" not in KINDS
    db.tables["notification_prefs"] = [{"user_id": FAN_ID, "prefs": {**dict.fromkeys(KINDS, False), "announcement": False}}]
    send(people)
    assert FAN_ID in {n["user_id"] for n in notes(db)}


def test_it_doesnt_say_which_admin_sent_it(people, db):
    send(people, by=OTHER_ADMIN_ID, audience="user", user_id=FAN_ID)
    assert OTHER_ADMIN_ID not in str(notes(db)) and "Otto" not in str(notes(db)) and people[OTHER_ADMIN_ID]["email"] not in str(notes(db))


# -- who may send it -----------------------------------------------------------------------
@pytest.mark.parametrize("by", [ADMIN_ID, LEGACY_ID])
def test_admins_may(people, by):
    assert send(people, by).status_code == 201


@pytest.mark.parametrize("by", [MOD_ID, FAN_ID])
def test_moderators_and_others_may_not(people, db, by):
    assert send(people, by).status_code == 403
    assert notes(db) == log(db) == []


@pytest.mark.parametrize("by", [MOD_ID, FAN_ID])
def test_the_route_itself_refuses_everyone_but_admins(people, monkeypatch, by):
    """Not only the second check, in announcements.send."""
    asked = []
    monkeypatch.setattr(announcements, "send", lambda *args: asked.append(args))
    assert send(people, by).status_code == 403
    assert asked == []


def test_it_needs_sign_in(db):
    app.dependency_overrides.clear()
    assert TestClient(app).post(SEND, json={"audience": "everyone", **TEXT}).status_code == 401


def test_the_role_is_checked_again_when_sending(people, db, monkeypatch):
    forgotten = []
    monkeypatch.setattr(admin_router, "forget_user", forgotten.append)
    before = people[ADMIN_ID]
    people[ADMIN_ID] = {**before, "app_metadata": {}}  # no longer an admin, but the signed-in identity is older
    resp = as_user(before).post(SEND, json={"audience": "everyone", **TEXT})
    assert (resp.status_code, resp.json()["detail"]) == (403, "Admin privileges required.")
    assert forgotten == [ADMIN_ID]
    assert notes(db) == log(db) == []


# -- the text and the audience ---------------------------------------------------------------
def test_the_longest_text_fits_and_is_kept_as_it_is(people, db):
    title, message = "টা" * 40, "<b>⚽</b> & " + "x" * 489
    assert (len(title), len(message)) == (80, 500)
    assert send(people, title=title, message=message).status_code == 201
    assert {(n["title"], n["body"]) for n in notes(db)} == {(title, message)}  # plain text: the app escapes it


def test_the_text_is_tidied(people, db):
    send(people, title="  Hello\n  all\x00 ", message="\r\n One\r\n\n\n\nTwo\x07 \n")
    assert {(n["title"], n["body"]) for n in notes(db)} == {("Hello all", "One\n\nTwo")}


@pytest.mark.parametrize("changes,detail", [
    ({"title": "x" * 81}, "The title can be at most 80 characters."), ({"title": " \n\u200b "}, "Write a title first."),
    ({"message": "x" * 501}, "The message can be at most 500 characters."), ({"message": ""}, "Write a message first."),
])  # fmt: skip
def test_a_wrong_text_is_refused(people, db, changes, detail):
    resp = send(people, **changes)
    assert (resp.status_code, resp.json()["detail"]) == (422, detail)
    assert notes(db) == log(db) == []


@pytest.mark.parametrize("changes", [
    {"audience": "user"}, {"audience": "everyone", "user_id": FAN_ID}, {"audience": "moderators", "user_id": FAN_ID},
    {"audience": "fans"}, {"audience": "user", "user_id": "fan"}, {"link": "https://x.io"}, {"title": None},
])  # fmt: skip
def test_a_wrong_request_is_refused(people, db, changes):
    assert send(people, **changes).status_code == 422
    assert notes(db) == log(db) == []


def test_an_account_that_is_gone(people, db):
    resp = send(people, audience="user", user_id="00000000-0000-4000-8000-000000000099")
    assert (resp.status_code, resp.json()["detail"]) == (404, "That account is no longer there.")
    assert notes(db) == log(db) == []


# -- sending it again ------------------------------------------------------------------------
@pytest.mark.parametrize("audience", [{"audience": "everyone"}, {"audience": "moderators"}, {"audience": "user", "user_id": FAN_ID}])
def test_the_same_again_reaches_nobody_twice(people, db, audience):
    first = send(people, **audience).json()
    count = len(notes(db))
    again = send(people, **audience, title=f" {TEXT['title']} ")  # the same once tidied
    assert (again.status_code, again.json()) == (201, {**first, "already_sent": True})
    assert send(people, by=OTHER_ADMIN_ID, **audience).json()["already_sent"] is True  # nor when another admin sends it
    assert len(notes(db)) == count and len(log(db)) == 1


def test_a_deleted_one_doesnt_come_back_but_the_next_one_arrives(people, db):
    def shown():
        return as_user(people[FAN_ID]).get("/api/v1/notifications/").json()["notifications"]

    send(people)
    as_user(people[FAN_ID]).delete(f"/api/v1/notifications/{shown()[0]['id']}")
    assert send(people).json()["already_sent"] is True
    assert shown() == []
    send(people, title="Other")
    assert [n["title"] for n in shown()] == ["Other"]


def test_after_ten_minutes_it_is_a_new_one(people, db):
    send(people)
    for minutes, count in ((9, 1), (11, 2)):
        log(db)[0]["created_at"] = (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()
        assert send(people).json()["already_sent"] is (count == 1)
        assert len(log(db)) == count and len(notes(db)) == count * len(EVERYONE)


@pytest.mark.parametrize("changes", [
    {"title": "Other"}, {"message": "Other"}, {"audience": "moderators"}, {"audience": "user", "user_id": FAN_ID},
])  # fmt: skip
def test_a_different_one_is_sent(people, db, changes):
    send(people)
    assert send(people, **changes).json()["already_sent"] is False
    assert len(log(db)) == 2


def test_the_same_text_to_another_person_is_sent(people, db):
    for user_id in (FAN_ID, OTHER_FAN_ID):
        assert send(people, audience="user", user_id=user_id).json()["already_sent"] is False
    assert [n["user_id"] for n in notes(db)] == [FAN_ID, OTHER_FAN_ID]


def test_a_double_click(people, db):
    client, real = as_user(people[ADMIN_ID]), moderation.logged

    def slow(*args):  # so the second one arrives while the first is being sent
        time.sleep(0.2)
        return real(*args)

    with pytest.MonkeyPatch.context() as patch, ThreadPoolExecutor(2) as pool:
        patch.setattr(moderation, "logged", slow)
        answers = list(pool.map(lambda _: client.post(SEND, json={"audience": "everyone", **TEXT}).json(), range(2)))
    assert sorted(a["already_sent"] for a in answers) == [False, True]
    assert len(notes(db)) == len(EVERYONE) and len(log(db)) == 1


# -- the log -------------------------------------------------------------------------------
def test_the_log_has_who_what_and_to_whom(people, db):
    send(people)
    send(people, audience="moderators")
    send(people, audience="user", user_id=FAN_ID)
    resp = as_user(people[ADMIN_ID]).get(LOG)
    entries = resp.json()["entries"]
    assert [e["action"] for e in entries] == ["announce_user", "announce_moderators", "announce_everyone"]
    assert [e["target"] and e["target"]["name"] for e in entries] == ["Fay", None, None]
    for e in entries:
        assert e["actor"]["name"] == "Ada" and e["comment_text"] == f"{TEXT['title']}\n\n{TEXT['message']}"
        assert e["external_match_id"] is None and e["muted_until"] is None
    assert not any(i in resp.text for i in EVERYONE)
    assert as_user(people[MOD_ID]).get(LOG).status_code == 403


# -- failures ------------------------------------------------------------------------------
def test_a_refused_send_leaves_no_entry_and_can_be_tried_again(people, db, monkeypatch):
    mend = break_notifications(monkeypatch, database_error("57014", "canceling statement due to statement timeout"))
    resp = send(people)
    assert resp.status_code == 503 and "nobody gets it twice" in resp.json()["detail"]
    assert notes(db) == log(db) == []
    mend()
    assert send(people).json()["already_sent"] is False
    assert len(notes(db)) == len(EVERYONE) and len(log(db)) == 1


@pytest.mark.parametrize("written", [True, False])
def test_trying_again_after_a_lost_connection(people, db, monkeypatch, written):
    """The first may or may not have been written: after the second, everyone has it once."""
    mend = break_notifications(monkeypatch, httpx.RemoteProtocolError("Server disconnected"), after=written)
    assert send(people).status_code == 503
    assert len(notes(db)) == (len(EVERYONE) if written else 0)
    mend()
    assert send(people).json() == {"people": len(EVERYONE), "already_sent": True}
    assert sorted(n["user_id"] for n in notes(db)) == sorted(EVERYONE) and len(log(db)) == 1


def test_without_the_log_nothing_is_sent(people, db, monkeypatch):
    real = FakeQuery.execute

    def execute(self):
        if self.name == "moderation_log" and self.op == "insert":
            raise database_error("42P01", 'relation "moderation_log" does not exist')
        return real(self)

    monkeypatch.setattr(FakeQuery, "execute", execute)
    assert send(people).status_code == 503
    assert notes(db) == []
