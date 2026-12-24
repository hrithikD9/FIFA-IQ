"""Mutes: who can mute whom and for how long, what a muted person can't do, and ending a mute."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import RateLimiter
from app.main import app
from app.routers import comments as comments_router
from app.services import mutes
from tests.fake_supabase import FakeQuery
from tests.test_comments import URL, CommentsQuery, as_user, database_error, db, flag, post  # noqa: F401 (db is a fixture)
from tests.test_roles import ADMIN_ID, FAN_ID, LEGACY_ID, MOD_ID, OTHER_ADMIN_ID, account, accounts, change  # noqa: F401 (accounts is a fixture)

MUTES = "/api/v1/admin/mutes"
OTHER_FAN_ID, OTHER_MOD_ID = "00000000-0000-4000-8000-000000000006", "00000000-0000-4000-8000-000000000007"


@pytest.fixture
def people(accounts, db, monkeypatch):
    accounts.users[OTHER_FAN_ID] = account(OTHER_FAN_ID, "Bo")
    accounts.users[OTHER_MOD_ID] = account(OTHER_MOD_ID, "Mia", role="moderator")
    monkeypatch.setattr(mutes, "supabase", db)
    return accounts.users


def mute_url(comment_id):
    return f"/api/v1/admin/comments/{comment_id}/mute"


def mute(people, comment_id, hours=1, by=MOD_ID):
    return as_user(people[by]).put(mute_url(comment_id), json={"hours": hours})


def log(db):
    return db.tables.get("moderation_log", [])


def ends_in(db, **time):
    """Change the only mute, so that it ends this far from now."""
    db.tables["user_mutes"][0]["muted_until"] = (datetime.now(timezone.utc) + timedelta(**time)).isoformat()


def refusal(resp):
    assert resp.status_code == 403
    return resp.json()["detail"]


# -- muting --------------------------------------------------------------------------------
@pytest.mark.parametrize("hours,text", [(1, "1 hour"), (24, "24 hours"), (168, "7 days")])
@pytest.mark.parametrize("by", [MOD_ID, ADMIN_ID, LEGACY_ID])
def test_a_mute_stops_posting_and_editing(people, db, by, hours, text):
    own, other = post(people[FAN_ID], body="Rude").json()["id"], post(people[OTHER_FAN_ID]).json()["id"]
    before = datetime.now(timezone.utc)
    resp = mute(people, own, hours, by)
    assert resp.status_code == 200
    until = datetime.fromisoformat(resp.json()["muted_until"])
    assert abs(until - before - timedelta(hours=hours)) < timedelta(seconds=5)

    message = f"A moderator has paused your commenting. You can post again in about {text}."
    fan = as_user(people[FAN_ID])
    assert refusal(fan.post(URL, json={"body": "More"})) == message
    assert refusal(fan.post(URL, json={"body": "More", "reply_to": other})) == message
    assert refusal(fan.patch(f"/api/v1/comments/{own}", json={"body": "Ruder"})) == message
    assert sorted(c["body"] for c in db.tables["match_comments"]) == ["Rude", "Visca!"]
    assert fan.get(URL).json()["muted_until"] == resp.json()["muted_until"]
    assert as_user(people[OTHER_FAN_ID]).get(URL).json()["muted_until"] is None  # nobody else is told
    assert post(people[OTHER_FAN_ID]).status_code == 201
    assert db.loop_calls == 0


def test_likes_reports_and_deleting_still_work(people, db):
    own, other = post(people[FAN_ID]).json()["id"], post(people[OTHER_FAN_ID]).json()["id"]
    mute(people, own)
    fan = as_user(people[FAN_ID])
    assert fan.put(f"/api/v1/comments/{other}/like").json()["like_count"] == 1
    assert fan.delete(f"/api/v1/comments/{other}/like").status_code == 200
    assert fan.post(f"/api/v1/comments/{other}/report").status_code == 204
    assert fan.delete(f"/api/v1/comments/{own}").status_code == 204


def test_a_mute_ends_by_itself(people, db):
    own = post(people[FAN_ID]).json()["id"]
    mute(people, own)
    ends_in(db, seconds=-1)
    assert post(people[FAN_ID]).status_code == 201
    assert as_user(people[FAN_ID]).patch(f"/api/v1/comments/{own}", json={"body": "Sorry"}).status_code == 200
    assert as_user(people[FAN_ID]).get(URL).json()["muted_until"] is None
    assert as_user(people[MOD_ID]).get(MUTES).json() == {"mutes": []}


# The same cases as in frontend/src/utils/comments.test.js.
@pytest.mark.parametrize("minutes,text", [
    (0.1, "1 minute"), (1, "1 minute"), (20, "20 minutes"), (59, "59 minutes"), (60, "1 hour"), (89, "1 hour"), (90, "2 hours"),
    (185, "3 hours"), (24 * 60, "24 hours"), (47 * 60, "47 hours"), (48 * 60, "2 days"), (6.6 * 24 * 60, "7 days"), (7 * 24 * 60, "7 days"),
])  # fmt: skip
def test_the_message_says_about_how_long(people, db, minutes, text):
    mute(people, post(people[FAN_ID]).json()["id"])
    ends_in(db, minutes=minutes, seconds=1)
    assert refusal(post(people[FAN_ID])).endswith(f"You can post again in about {text}.")


def test_a_refused_comment_doesnt_use_up_the_limit(people, db, monkeypatch):
    mute(people, post(people[FAN_ID]).json()["id"])
    monkeypatch.setattr(comments_router, "post_limiter", RateLimiter(1, 10))
    assert [post(people[FAN_ID]).status_code for _ in range(3)] == [403] * 3
    ends_in(db, seconds=-1)
    assert post(people[FAN_ID]).status_code == 201


def test_muting_again_replaces_the_mute(people, db):
    own = post(people[FAN_ID]).json()["id"]
    mute(people, own, 168)
    (first,) = as_user(people[MOD_ID]).get(MUTES).json()["mutes"]
    until = mute(people, own, 1, by=OTHER_MOD_ID).json()["muted_until"]
    (second,) = as_user(people[MOD_ID]).get(MUTES).json()["mutes"]
    assert second["muted_until"] == until < first["muted_until"]
    assert [e["action"] for e in log(db)] == ["mute", "mute"]


# -- what the lists say about an author's mute ---------------------------------------------------
REPORTED = "/api/v1/admin/comments/reported"


def author_mutes(client, comment_id):
    """What this person gets with the comments, the replies to one of them, and (moderators) the reported ones, by id."""
    body, thread = client.get(URL).json(), client.get(f"/api/v1/comments/{comment_id}/replies").json()["replies"]
    return [{c["id"]: c.get("author_mute", "not sent") for c in rows} for rows in (body["top"], body["comments"], thread)]


@pytest.mark.parametrize("by", [MOD_ID, ADMIN_ID, LEGACY_ID])
def test_moderators_see_who_is_muted_on_every_comment(people, db, by):
    first, other = post(people[FAN_ID]).json()["id"], post(people[OTHER_FAN_ID]).json()["id"]
    reply = as_user(people[FAN_ID]).post(URL, json={"body": "Mine too", "reply_to": other}).json()["id"]
    for i in (first, other):
        flag(people[MOD_ID], i)
    client = as_user(people[by])
    assert author_mutes(client, other) == [{first: None, other: None}] * 2 + [{reply: None}]
    muted = mute(people, first, 24, by).json()
    assert set(muted) == {"id", "muted_until"}
    client = as_user(people[by])
    assert author_mutes(client, other) == [{first: muted, other: None}] * 2 + [{reply: muted}]
    resp = client.get(REPORTED)
    assert {c["id"]: c["author_mute"] for c in resp.json()["comments"]} == {first: muted, other: None}
    assert not any(user_id in resp.text + client.get(URL).text for user_id in people)
    assert client.delete(f"{MUTES}/{muted['id']}").status_code == 204  # the id is what ends it
    assert author_mutes(client, other)[1:] == [{first: None, other: None}, {reply: None}]
    assert [c["author_mute"] for c in client.get(REPORTED).json()["comments"]] == [None, None]


@pytest.mark.parametrize("reader", [FAN_ID, OTHER_FAN_ID])
def test_nobody_else_is_told(people, db, reader):
    """Not even the muted person, on their own comments: they get `muted_until`."""
    own, other = post(people[FAN_ID]).json()["id"], post(people[OTHER_FAN_ID]).json()["id"]
    as_user(people[FAN_ID]).post(URL, json={"body": "Hi", "reply_to": other})
    mute(people, own)
    client = as_user({**people[reader], "user_metadata": {**people[reader]["user_metadata"], "role": "moderator"}})
    found = [v for rows in author_mutes(client, other) for v in rows.values()]
    assert found == ["not sent"] * 5
    assert "author_mute" not in client.post(URL, json={"body": "New"}).text
    assert "author_mute" not in client.patch(f"/api/v1/comments/{other}", json={"body": "New"}).text
    assert client.get(REPORTED).status_code == 403


def test_a_mute_that_is_over_isnt_shown(people, db):
    own = post(people[FAN_ID]).json()["id"]
    flag(people[MOD_ID], own)
    mute(people, own)
    ends_in(db, seconds=-1)
    client = as_user(people[MOD_ID])
    assert client.get(URL).json()["comments"][0]["author_mute"] is None
    assert client.get(REPORTED).json()["comments"][0]["author_mute"] is None


@pytest.mark.parametrize("author", [ADMIN_ID, OTHER_ADMIN_ID, LEGACY_ID, OTHER_MOD_ID])
@pytest.mark.parametrize("by", [MOD_ID, ADMIN_ID])
def test_admins_and_moderators_cant_be_muted(people, db, by, author):
    resp = mute(people, post(people[author]).json()["id"], by=by)
    why = "You can't mute yourself." if by == author else "This person is an admin or a moderator, so they can't be muted."
    assert (resp.status_code, resp.json()["detail"]) == (409, why)
    assert not db.tables.get("user_mutes") and log(db) == []


def test_a_moderator_cant_mute_themselves(people, db):
    resp = mute(people, post(people[MOD_ID]).json()["id"])
    assert (resp.status_code, resp.json()["detail"]) == (409, "You can't mute yourself.") and log(db) == []


def test_the_role_is_read_from_the_account_now(people, db):
    """Not from the comment, nor from what the person may write in their own metadata."""
    own = post(people[FAN_ID]).json()["id"]
    people[FAN_ID] = {**people[FAN_ID], "user_metadata": {"role": "admin", "is_admin": True}}
    assert mute(people, own).status_code == 200
    db.tables["user_mutes"].clear()
    people[FAN_ID] = {**people[FAN_ID], "app_metadata": {"role": "moderator"}}
    assert mute(people, own).status_code == 409


@pytest.mark.parametrize("body", [{}, {"hours": 0}, {"hours": 2}, {"hours": 169}, {"hours": -1}, {"hours": "forever"}, {"hours": 1, "user_id": MOD_ID}])
def test_only_the_three_lengths(people, db, body):
    own = post(people[FAN_ID]).json()["id"]
    assert as_user(people[MOD_ID]).put(mute_url(own), json=body).status_code == 422
    assert not db.tables.get("user_mutes")


def test_a_comment_or_account_that_is_gone(people, db):
    assert mute(people, 999).status_code == 404
    own = post(people[FAN_ID]).json()["id"]
    del people[FAN_ID]
    assert mute(people, own).status_code == 404 and log(db) == []


# -- the list, and ending a mute -------------------------------------------------------------
def test_who_is_muted_now(people, db):
    for user_id, hours in ((FAN_ID, 24), (OTHER_FAN_ID, 1)):
        mute(people, post(people[user_id]).json()["id"], hours)
    resp = as_user(people[MOD_ID]).get(MUTES)
    found = resp.json()["mutes"]
    assert [m["name"] for m in found] == ["Bo", "Fay"]  # the first to end first
    assert all(set(m) == {"id", "name", "created_at", "muted_until"} for m in found)
    assert "@x.io" not in resp.text and not any(user_id in resp.text for user_id in people)
    resp = as_user(people[ADMIN_ID]).get(MUTES)
    assert [m["email"] for m in resp.json()["mutes"]] == ["bo@x.io", "fay@x.io"]
    assert not any(user_id in resp.text for user_id in people)
    assert db.loop_calls == 0


def test_a_name_that_isnt_allowed_isnt_shown(people, db):
    people[FAN_ID] = {**people[FAN_ID], "user_metadata": {"full_name": "FIFA-IQ model"}}
    mute(people, post(people[FAN_ID]).json()["id"])
    assert [m["name"] for m in as_user(people[MOD_ID]).get(MUTES).json()["mutes"]] == ["Fan 0000"]


@pytest.mark.parametrize("by", [OTHER_MOD_ID, ADMIN_ID])
def test_ending_a_mute(people, db, by):
    for user_id in (FAN_ID, OTHER_FAN_ID):
        mute(people, post(people[user_id]).json()["id"])
    client = as_user(people[by])
    mute_id = next(m["id"] for m in client.get(MUTES).json()["mutes"] if m["name"] == "Fay")
    assert client.delete(f"{MUTES}/{mute_id}").status_code == 204
    assert [m["name"] for m in client.get(MUTES).json()["mutes"]] == ["Bo"]
    assert client.delete(f"{MUTES}/{mute_id}").status_code == 404
    assert post(people[FAN_ID]).status_code == 201 and post(people[OTHER_FAN_ID]).status_code == 403
    assert [e["action"] for e in log(db)] == ["mute", "mute", "unmute"]


def test_a_mute_that_is_over_cant_be_ended(people, db):
    mute(people, post(people[FAN_ID]).json()["id"])
    ends_in(db, seconds=-1)
    assert as_user(people[MOD_ID]).delete(f"{MUTES}/{db.tables['user_mutes'][0]['id']}").status_code == 404
    assert [e["action"] for e in log(db)] == ["mute"]


@pytest.mark.parametrize("hours", [1, 24, 168])
@pytest.mark.parametrize("by", [OTHER_MOD_ID, ADMIN_ID])
def test_changing_how_long_a_mute_lasts(people, db, by, hours):
    mute_id = mute(people, post(people[FAN_ID]).json()["id"], 24).json()["id"]
    other = mute(people, post(people[OTHER_FAN_ID]).json()["id"], 24).json()
    ends_in(db, hours=3)
    before = datetime.now(timezone.utc)
    client = as_user(people[by])
    resp = client.patch(f"{MUTES}/{mute_id}", json={"hours": hours})
    assert resp.status_code == 200 and resp.json()["id"] == mute_id
    until = datetime.fromisoformat(resp.json()["muted_until"])
    assert abs(until - before - timedelta(hours=hours)) < timedelta(seconds=5)  # from now, not added to what was left
    shown = {m["id"]: m["muted_until"] for m in client.get(MUTES).json()["mutes"]}
    assert shown == {mute_id: resp.json()["muted_until"], other["id"]: other["muted_until"]}
    assert post(people[FAN_ID]).status_code == 403
    changed = as_user(people[ADMIN_ID]).get("/api/v1/admin/moderation-log").json()["entries"][0]
    assert (changed["action"], changed["target"]["name"], changed["muted_until"]) == ("mute", "Fay", resp.json()["muted_until"])
    assert (changed["comment_text"], changed["external_match_id"]) == (None, None) and len(log(db)) == 3


def test_a_mute_that_is_over_cant_be_changed(people, db):
    mute_id = mute(people, post(people[FAN_ID]).json()["id"]).json()["id"]
    ends_in(db, seconds=-1)
    client = as_user(people[MOD_ID])
    for i in (mute_id, 999):
        resp = client.patch(f"{MUTES}/{i}", json={"hours": 24})
        assert (resp.status_code, resp.json()["detail"]) == (404, "That mute is already over.")
    assert len(log(db)) == 1 and post(people[FAN_ID]).status_code == 201


def test_a_mute_ended_at_the_same_moment_doesnt_come_back(people, db, monkeypatch):
    mute_id = mute(people, post(people[FAN_ID]).json()["id"]).json()["id"]
    real = CommentsQuery.execute

    def execute(self):
        if (self.name, self.op) == ("user_mutes", "update"):
            db.tables["user_mutes"].clear()
        return real(self)

    monkeypatch.setattr(CommentsQuery, "execute", execute)
    assert as_user(people[MOD_ID]).patch(f"{MUTES}/{mute_id}", json={"hours": 24}).status_code == 404
    assert db.tables["user_mutes"] == [] and [e["action"] for e in log(db)] == ["mute"]


@pytest.mark.parametrize("body", [{}, {"hours": 2}, {"hours": 24, "user_id": MOD_ID}])
def test_a_change_has_the_same_three_lengths(people, db, body):
    made = mute(people, post(people[FAN_ID]).json()["id"]).json()
    assert as_user(people[MOD_ID]).patch(f"{MUTES}/{made['id']}", json=body).status_code == 422
    assert db.tables["user_mutes"][0]["muted_until"] == made["muted_until"]


# -- the log and errors ----------------------------------------------------------------------
def test_the_log_has_the_mute_and_its_end(people, db):
    until = mute(people, post(people[FAN_ID], body="Rude").json()["id"], 24).json()["muted_until"]
    admin = as_user(people[ADMIN_ID])
    admin.delete(f"{MUTES}/{admin.get(MUTES).json()['mutes'][0]['id']}")
    ended, muted = admin.get("/api/v1/admin/moderation-log").json()["entries"]
    assert (muted["action"], muted["actor"]["name"], muted["target"]["name"]) == ("mute", "Mo", "Fay")
    assert (muted["comment_text"], muted["external_match_id"], muted["muted_until"]) == ("Rude", 7, until)
    assert (ended["action"], ended["actor"]["name"], ended["target"]["name"]) == ("unmute", "Ada", "Fay")
    assert (ended["comment_text"], ended["external_match_id"], ended["muted_until"]) == (None, None, None)


@pytest.mark.parametrize("op", ["upsert", "update", "delete"])
@pytest.mark.parametrize("error,logged", [(database_error("57014", "timeout"), 0), (httpx.ReadTimeout("slow"), 1)])
def test_a_failed_change(people, db, monkeypatch, op, error, logged):
    """Refused by the database: no entry. A lost connection: it may have been made, so the entry stays."""
    own = post(people[FAN_ID]).json()["id"]
    if op != "upsert":
        mute(people, own)
    before = len(log(db))
    real = CommentsQuery.execute

    def execute(self):
        if (self.name, self.op) == ("user_mutes", op):
            raise error
        return real(self)

    monkeypatch.setattr(CommentsQuery, "execute", execute)
    if op == "upsert":
        resp = mute(people, own)
    else:
        body = {"hours": 1} if op == "update" else None
        resp = as_user(people[MOD_ID]).request("PATCH" if op == "update" else "DELETE", f"{MUTES}/{db.tables['user_mutes'][0]['id']}", json=body)
    assert resp.status_code == 503 and len(log(db)) == before + logged


def test_nothing_is_posted_when_the_mutes_cant_be_read(people, db, monkeypatch):
    own = post(people[FAN_ID]).json()["id"]
    real = FakeQuery.execute

    def execute(self):
        if self.name == "user_mutes":
            raise httpx.ReadTimeout("slow")
        return real(self)

    monkeypatch.setattr(FakeQuery, "execute", execute)
    fan = as_user(people[FAN_ID])
    for resp in (post(people[FAN_ID]), fan.patch(f"/api/v1/comments/{own}", json={"body": "New"}), as_user(people[MOD_ID]).get(MUTES)):
        assert resp.status_code == 503
    assert [c["body"] for c in db.tables["match_comments"]] == ["Visca!"]


# -- who may do it ---------------------------------------------------------------------------
def test_only_moderators_and_admins(people, db):
    own = post(people[OTHER_FAN_ID]).json()["id"]
    mute(people, own)
    calls = [("PUT", mute_url(own), {"hours": 1}), ("GET", MUTES, None)]
    calls += [(method, f"{MUTES}/{db.tables['user_mutes'][0]['id']}", body) for method, body in (("PATCH", {"hours": 1}), ("DELETE", None))]
    pretender = {**people[FAN_ID], "user_metadata": {"role": "moderator", "is_admin": True}}
    for method, path, body in calls:
        assert as_user(pretender).request(method, path, json=body).status_code == 403
    app.dependency_overrides.clear()
    for method, path, body in calls:
        assert TestClient(app).request(method, path, json=body).status_code == 401
    assert len(db.tables["user_mutes"]) == 1 and len(log(db)) == 1


def test_someone_muted_becomes_a_moderator_only_after_it_ends(people, accounts, db):
    mute(people, post(people[FAN_ID]).json()["id"])
    assert change(accounts, "PUT", FAN_ID).status_code == 409
    client = as_user(people[MOD_ID])
    client.delete(f"{MUTES}/{client.get(MUTES).json()['mutes'][0]['id']}")
    assert change(accounts, "PUT", FAN_ID).status_code == 200


def test_the_reports_list_says_which_comments_are_yours(people, db):
    own, other = post(people[ADMIN_ID]).json()["id"], post(people[FAN_ID]).json()["id"]
    for i in (own, other):
        flag(people[OTHER_FAN_ID], i)
    found = as_user(people[ADMIN_ID]).get("/api/v1/admin/comments/reported").json()["comments"]
    assert {c["id"]: c["is_mine"] for c in found} == {own: True, other: False}
