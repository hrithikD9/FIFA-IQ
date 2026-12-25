"""The admin pages share one short-lived list of accounts, and a change shows at once."""

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from app.services import account_list, announcements
from tests.test_comments import as_user, db, post  # noqa: F401 (db is a fixture)
from tests.test_mutes import MUTES, mute, people  # noqa: F401 (people is a fixture)
from tests.test_roles import ADMIN_ID, FAN_ID, MOD_ID, account, accounts, change  # noqa: F401 (accounts is a fixture)

ADMIN = "/api/v1/admin"
OVERVIEW, USERS, LOG = f"{ADMIN}/overview", f"{ADMIN}/users", f"{ADMIN}/moderation-log"
NEW_ID = "00000000-0000-4000-8000-000000000009"


@pytest.fixture
def loads(people, accounts, monkeypatch):
    """The times the full list was asked for."""
    calls = []
    real = accounts.list_users

    def list_users(page, per_page):
        calls.append(page)
        time.sleep(0.1)  # so requests at the same moment find it still loading
        return real(page, per_page)

    monkeypatch.setattr(accounts, "list_users", list_users)
    return calls


def get(people, path, by=ADMIN_ID):
    resp = as_user(people[by]).get(path)
    assert resp.status_code == 200, resp.text
    return resp.json()


def shown_users(people):
    return {u["id"]: u["role"] for u in get(people, USERS)["users"]}


def test_one_visit_loads_the_list_once(people, db, loads):
    mute(people, post(people[FAN_ID]).json()["id"])
    client = as_user(people[ADMIN_ID])
    with ThreadPoolExecutor(4) as pool:  # as the page does: all at the same moment
        answers = list(pool.map(client.get, (OVERVIEW, USERS, MUTES, LOG)))
    assert [r.status_code for r in answers] == [200] * 4
    overview, users, mutes, log = (r.json() for r in answers)
    assert overview["users"]["total"] == users["total"] == len(people)
    assert mutes["mutes"][0]["email"] == log["entries"][0]["target"]["email"] == people[FAN_ID]["email"]
    assert loads == [1]


def test_the_list_is_loaded_again_after_a_moment(people, loads, monkeypatch):
    get(people, USERS)
    now = time.monotonic()
    monkeypatch.setattr(account_list, "time", SimpleNamespace(monotonic=lambda: now + account_list.KEEP_SECONDS - 1))
    people[NEW_ID] = account(NEW_ID, "Nia")
    assert NEW_ID not in shown_users(people) and loads == [1]
    monkeypatch.setattr(account_list, "time", SimpleNamespace(monotonic=lambda: now + account_list.KEEP_SECONDS + 1))
    assert NEW_ID in shown_users(people) and loads == [1, 1]


# -- changes show at once ------------------------------------------------------------------
def test_a_role_change_shows_at_once(people, accounts, loads):
    assert shown_users(people)[FAN_ID] == "user"
    assert change(accounts, "PUT", FAN_ID).status_code == 200
    assert shown_users(people)[FAN_ID] == "moderator"
    assert change(accounts, "DELETE", FAN_ID).status_code == 200
    assert shown_users(people)[FAN_ID] == "user"


def test_a_deleted_account_is_gone_at_once(people, monkeypatch):
    assert FAN_ID in shown_users(people)
    monkeypatch.setattr("app.services.profiles.delete_account", lambda user: people.pop(user["id"]))
    assert as_user(people[FAN_ID]).request("DELETE", "/api/v1/profile/", json={"confirm": "DELETE"}).status_code == 200
    assert FAN_ID not in shown_users(people)


def test_mutes_show_at_once_also_of_a_new_account(people, db, loads):
    get(people, USERS)
    people[NEW_ID] = account(NEW_ID, "Nia")  # signed up after the list was loaded
    mute_id = mute(people, post(people[NEW_ID]).json()["id"]).json()["id"]
    assert [m["name"] for m in get(people, MUTES)["mutes"]] == ["Nia"]
    assert get(people, LOG)["entries"][0]["target"]["name"] == "Nia"
    assert loads == [1, 1]
    assert as_user(people[MOD_ID]).delete(f"{MUTES}/{mute_id}").status_code == 204
    assert get(people, MUTES)["mutes"] == [] and get(people, LOG)["entries"][0]["action"] == "unmute"
    assert loads == [1, 1]


def test_deleted_people_in_the_log_do_not_cause_loads(people, db, loads):
    mute(people, post(people[FAN_ID]).json()["id"])
    db.tables["moderation_log"][0]["target_user_id"] = None  # what the database does when the account is deleted
    for _ in range(3):
        assert get(people, LOG)["entries"][0]["target"] is None
    assert loads == [1]


def test_a_list_that_was_being_loaded_during_a_change_is_not_kept():
    started, changed = threading.Event(), threading.Event()

    def slow():
        started.set()
        assert changed.wait(5)
        return [{"id": "old"}]

    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(account_list.everyone, slow)
        assert started.wait(5)
        account_list.forget()  # doesn't wait for the load: it is called on the event loop too
        after = pool.submit(account_list.everyone, lambda: [{"id": "new"}])
        changed.set()
        assert first.result(5) == [{"id": "old"}] and after.result(5) == [{"id": "new"}]
    assert account_list.everyone(lambda: []) == [{"id": "new"}]


def test_a_failed_load_is_not_kept(people, accounts, monkeypatch):
    real = accounts.list_users

    def fail(page, per_page):
        raise RuntimeError("Server disconnected")

    monkeypatch.setattr(accounts, "list_users", fail)
    assert as_user(people[ADMIN_ID]).get(USERS).status_code == 503
    monkeypatch.setattr(accounts, "list_users", real)
    assert len(shown_users(people)) == len(people)


# -- what decides something is never read from the list ------------------------------------
def test_someone_who_is_no_longer_an_admin_is_refused_at_once(people, accounts, db):
    get(people, USERS)
    signed_in = people[ADMIN_ID]  # the identity of the request may be a minute old
    people[ADMIN_ID] = {**signed_in, "app_metadata": {}}  # changed in Supabase, not in the app
    client = as_user(signed_in)
    assert client.put(f"{ADMIN}/users/{FAN_ID}/moderator").status_code == 403
    note = {"audience": "everyone", "title": "Hi", "message": "All"}
    assert client.post(f"{ADMIN}/announcements", json=note).status_code == 403
    assert not db.tables.get("moderation_log") and not db.tables.get("notifications")


def test_an_announcement_reaches_someone_who_signed_up_a_moment_ago(people, db, monkeypatch):
    monkeypatch.setattr(announcements, "supabase", db)
    get(people, USERS)
    people[NEW_ID] = account(NEW_ID, "Nia")
    sent = as_user(people[ADMIN_ID]).post(f"{ADMIN}/announcements", json={"audience": "everyone", "title": "Hi", "message": "All"})
    assert sent.status_code == 201 and sent.json()["people"] == len(people)
    assert NEW_ID in {n["user_id"] for n in db.tables["notifications"]}
