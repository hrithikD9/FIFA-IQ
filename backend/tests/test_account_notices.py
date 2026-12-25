"""Account notices: what people are told about a moderator's or an admin's action, what they aren't, and failures."""

import logging
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.routers import admin as admin_router
from app.routers import notifications as notifications_router
from app.services import mutes
from app.services.notifier import KINDS
from app.services.providers import ProviderRateLimited
from tests.fake_supabase import FakeQuery
from tests.test_comments import URL, CommentsQuery, as_user, db, flag, post  # noqa: F401 (db is a fixture)
from tests.test_mutes import MUTES, OTHER_FAN_ID, ends_in, log, mute, people  # noqa: F401 (people is a fixture)
from tests.test_roles import ADMIN_ID, FAN_ID, LEGACY_ID, MOD_ID, OTHER_ADMIN_ID, accounts, url  # noqa: F401 (accounts is a fixture)

COMMENTS = "/api/v1/admin/comments"
ON = " on FC Barcelona vs Sevilla FC"
STAFF = {ADMIN_ID: "Ada", OTHER_ADMIN_ID: "Otto", LEGACY_ID: "Lena", MOD_ID: "Mo"}


@pytest.fixture(autouse=True)
def bell(people, db, monkeypatch):
    monkeypatch.setattr(notifications_router, "supabase", db)


def inbox(people, user_id=FAN_ID):
    """The person's notices as their browser gets them, the oldest first."""
    items = as_user(people[user_id]).get("/api/v1/notifications/").json()["notifications"]
    assert all(n["kind"] == "account" and n.get("link") is None and n["read_at"] is None for n in items)
    return sorted(items, key=lambda n: n["id"])


def titles(people, user_id=FAN_ID):
    return [n["title"] for n in inbox(people, user_id)]


def notices(db):
    return db.tables.get("notifications", [])


def remove(people, comment_id, by=MOD_ID):
    return as_user(people[by]).delete(f"{COMMENTS}/{comment_id}")


def reply(people, to, body="Mine too", by=FAN_ID):
    return as_user(people[by]).post(URL, json={"body": body, "reply_to": to}).json()["id"]


# -- the six notices -----------------------------------------------------------------------
@pytest.mark.parametrize("by", [ADMIN_ID, LEGACY_ID])
def test_becoming_and_no_longer_being_a_moderator(people, db, by):
    admin = as_user(people[by])
    assert admin.put(url(FAN_ID)).json() == {"role": "moderator"}
    assert admin.delete(url(FAN_ID)).json() == {"role": "user"}
    made, taken = inbox(people)
    assert made["title"] == "You’re now a moderator" and "Moderation page" in made["body"]
    assert taken["title"] == "You’re no longer a moderator" and taken["body"]
    assert made["data"] == taken["data"] == {}
    assert db.loop_calls == 0


@pytest.mark.parametrize("hours,text", [(1, "1 hour"), (24, "24 hours"), (168, "7 days")])
@pytest.mark.parametrize("by", [MOD_ID, ADMIN_ID])
def test_a_mute(people, db, by, hours, text):
    answer = mute(people, post(people[FAN_ID], body="Rude\n\nwords").json()["id"], hours, by).json()
    (n,) = inbox(people)
    assert n["title"] == "Your commenting is paused"
    assert n["body"] == f"A moderator has paused your commenting for {text}. Likes and reports still work.\n\nYour comment: “Rude words”"
    assert n["data"] == {"muted_until": answer["muted_until"]}
    assert set(answer) == {"id", "muted_until"}  # the moderator's answer is as before
    assert db.loop_calls == 0


def test_a_changed_mute(people, db):
    comment_id = post(people[FAN_ID], body="Rude").json()["id"]
    mute_id = mute(people, comment_id, 1).json()["id"]
    answer = as_user(people[MOD_ID]).patch(f"{MUTES}/{mute_id}", json={"hours": 168}).json()
    assert set(answer) == {"id", "muted_until"}
    again = mute(people, comment_id, 24).json()  # muting someone who is muted already
    _, changed, replaced = inbox(people)
    text = "A moderator has changed how long your commenting is paused. It is now {}, from the time of this notice."
    assert changed["title"] == replaced["title"] == "Your pause has changed"
    assert (changed["body"], replaced["body"]) == (text.format("7 days"), text.format("24 hours"))
    assert (changed["data"], replaced["data"]) == ({"muted_until": answer["muted_until"]}, {"muted_until": again["muted_until"]})


def test_a_mute_after_an_ended_one_is_a_new_one(people, db):
    comment_id = post(people[FAN_ID]).json()["id"]
    mute(people, comment_id)
    ends_in(db, seconds=-1)
    mute(people, comment_id)
    assert titles(people) == ["Your commenting is paused"] * 2


def test_a_deleted_notice_doesnt_stop_the_next(people, db):
    mute_id = mute(people, post(people[FAN_ID]).json()["id"]).json()["id"]
    as_user(people[FAN_ID]).delete(f"/api/v1/notifications/{inbox(people)[0]['id']}")
    assert titles(people) == []
    as_user(people[MOD_ID]).delete(f"{MUTES}/{mute_id}")
    assert titles(people) == ["You can comment again"]


def test_an_unmute(people, db):
    mute_id = mute(people, post(people[FAN_ID]).json()["id"]).json()["id"]
    assert as_user(people[MOD_ID]).delete(f"{MUTES}/{mute_id}").status_code == 204
    n = inbox(people)[-1]
    assert (n["title"], n["body"], n["data"]) == ("You can comment again", "A moderator has ended the pause on your commenting.", {})


@pytest.mark.parametrize("by", [MOD_ID, ADMIN_ID])
def test_a_removed_comment_and_reply(people, db, by):
    first = post(people[FAN_ID], body="Bad").json()["id"]
    second = reply(people, first, "Worse")
    assert remove(people, second, by).status_code == remove(people, first, by).status_code == 204
    a, b = inbox(people)
    assert (a["title"], a["body"]) == ("Your reply was removed", f"A moderator removed your reply{ON}.\n\nYour reply: “Worse”")
    assert (b["title"], b["body"]) == ("Your comment was removed", f"A moderator removed your comment{ON}.\n\nYour comment: “Bad”")
    assert db.loop_calls == 0


@pytest.mark.parametrize("error", [ProviderRateLimited(), RuntimeError("unexpected")])
def test_without_football_data_the_match_is_left_out(people, db, monkeypatch, error):
    class Down:
        async def match(self, _):
            raise error

    comment_id = post(people[FAN_ID], body="Bad").json()["id"]
    monkeypatch.setattr(admin_router, "get_football_service", lambda: Down())
    remove(people, comment_id)
    assert inbox(people)[0]["body"] == "A moderator removed your comment.\n\nYour comment: “Bad”"


def test_a_long_comment_is_cut(people, db):
    remove(people, post(people[FAN_ID], body="x" * 120).json()["id"])
    remove(people, post(people[FAN_ID], body="y" * 119 + " zz").json()["id"])
    whole, cut = (n["body"].split(": ")[1] for n in inbox(people))
    assert (whole, cut) == (f"“{'x' * 120}”", f"“{'y' * 119}…”")


# -- what they don't say, and who isn't told -------------------------------------------------
def test_only_that_person_is_told_and_never_who_did_it(people, db):
    comment_id = post(people[FAN_ID], body="Bad").json()["id"]
    mute_id = mute(people, comment_id, 1, MOD_ID).json()["id"]
    as_user(people[LEGACY_ID]).patch(f"{MUTES}/{mute_id}", json={"hours": 24})
    as_user(people[ADMIN_ID]).delete(f"{MUTES}/{mute_id}")
    remove(people, comment_id, OTHER_ADMIN_ID)
    for method in ("PUT", "DELETE"):
        as_user(people[ADMIN_ID]).request(method, url(FAN_ID))
    assert len(notices(db)) == 6 == len({n["dedupe_key"] for n in notices(db)})
    for row in notices(db):  # the whole row reaches the browser through Realtime
        assert row["user_id"] == FAN_ID
        text = str({k: v for k, v in row.items() if k != "user_id"})
        assert not any(i in text or people[i]["email"] in text or f"{name} " in text for i, name in STAFF.items())


def test_the_settings_cant_turn_them_off(people, db):
    assert "account" not in KINDS
    db.tables["notification_prefs"] = [{"user_id": FAN_ID, "prefs": {**dict.fromkeys(KINDS, False), "account": False}}]
    mute(people, post(people[FAN_ID]).json()["id"])
    assert titles(people) == ["Your commenting is paused"]


def test_no_notice_for_hiding_keeping_or_a_mute_running_out(people, db):
    comment_id = post(people[FAN_ID]).json()["id"]
    for i in (OTHER_FAN_ID, MOD_ID, ADMIN_ID):
        flag(people[i], comment_id)
    assert db.tables["match_comments"][0]["hidden_at"]  # three reports hid it
    assert as_user(people[MOD_ID]).delete(f"{COMMENTS}/{comment_id}/reports").status_code == 204
    assert notices(db) == []
    mute(people, comment_id)
    ends_in(db, seconds=-1)
    assert as_user(people[FAN_ID]).get(URL).json()["muted_until"] is None
    assert len(notices(db)) == 1  # only the mute's own


def test_no_notice_for_an_admins_own_comment(people, db):
    assert remove(people, post(people[ADMIN_ID]).json()["id"], ADMIN_ID).status_code == 204
    remove(people, post(people[ADMIN_ID]).json()["id"], OTHER_ADMIN_ID)
    assert titles(people, ADMIN_ID) == ["Your comment was removed"]  # by the other admin


def test_people_whose_replies_went_with_the_comment_arent_told(people, db):
    comment_id = post(people[FAN_ID]).json()["id"]
    reply(people, comment_id, by=OTHER_FAN_ID)
    db.tables["notifications"] = []  # the one about the reply
    remove(people, comment_id)
    assert [n["user_id"] for n in notices(db)] == [FAN_ID]


def test_deleting_your_own_comment_tells_nobody(people, db):
    comment_id = post(people[FAN_ID]).json()["id"]
    assert as_user(people[FAN_ID]).delete(f"/api/v1/comments/{comment_id}").status_code == 204
    assert notices(db) == []


def test_nothing_done_nobody_told(people, db):
    client = as_user(people[ADMIN_ID])
    assert client.put(url(MOD_ID)).json() == {"role": "moderator"}  # is one already
    assert client.delete(url(FAN_ID)).json() == {"role": "user"}
    assert client.put(url(OTHER_ADMIN_ID)).status_code == 409
    assert client.delete(f"{COMMENTS}/999").status_code == 404
    assert client.put(f"{COMMENTS}/999/mute", json={"hours": 1}).status_code == 404
    assert client.patch(f"{MUTES}/999", json={"hours": 1}).status_code == 404
    assert client.delete(f"{MUTES}/999").status_code == 404
    assert mute(people, post(people[MOD_ID]).json()["id"], by=ADMIN_ID).status_code == 409
    assert notices(db) == []


def test_a_refused_action_tells_nobody(people, db, monkeypatch):
    comment_id = post(people[FAN_ID]).json()["id"]
    real = CommentsQuery.execute

    def execute(self):
        if self.name in ("match_comments", "user_mutes") and self.op in ("delete", "upsert"):
            raise httpx.ConnectError("no connection")
        return real(self)

    monkeypatch.setattr(CommentsQuery, "execute", execute)
    assert remove(people, comment_id).status_code == mute(people, comment_id).status_code == 503
    assert notices(db) == []


# -- failures ------------------------------------------------------------------------------
def test_a_failed_notice_changes_nothing_and_is_logged(people, db, monkeypatch, caplog):
    first, second = post(people[FAN_ID]).json()["id"], post(people[FAN_ID]).json()["id"]
    real = FakeQuery.execute

    def execute(self):
        if self.name == "notifications":
            raise httpx.ConnectError("no connection")
        return real(self)

    monkeypatch.setattr(FakeQuery, "execute", execute)
    caplog.set_level(logging.WARNING, logger="app.services.account_notices")
    resp = mute(people, first)
    assert resp.status_code == 200
    its_url = f"{MUTES}/{resp.json()['id']}"
    admin = as_user(people[ADMIN_ID])
    assert admin.patch(its_url, json={"hours": 24}).status_code == 200
    assert db.tables["user_mutes"][0]["muted_until"] > (datetime.now(timezone.utc) + timedelta(hours=23)).isoformat()
    assert admin.delete(its_url).status_code == 204
    assert admin.delete(f"{COMMENTS}/{first}").status_code == 204
    assert admin.put(url(FAN_ID)).json() == {"role": "moderator"}
    assert admin.delete(url(FAN_ID)).json() == {"role": "user"}

    assert db.tables["user_mutes"] == [] and [c["id"] for c in db.tables["match_comments"]] == [second]
    assert [e["action"] for e in log(db)] == ["mute", "mute", "unmute", "remove_comment", "make_moderator", "remove_moderator"]
    assert len(caplog.records) == 6 and all("Account notice failed" in r.getMessage() for r in caplog.records)


def test_every_length_of_a_mute_has_a_text():
    from app.routers.admin import MuteIn
    from app.services.account_notices import _LASTS

    assert set(MuteIn.model_fields["hours"].annotation.__args__) == set(_LASTS)
