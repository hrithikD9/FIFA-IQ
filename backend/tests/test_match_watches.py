""""Notify me" matches in the account, and the switch for goals and countdowns on /admin."""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import notifications as notifications_router
from app.services import jobs, live_watcher, match_alerts, match_watches, moderation, profiles
from app.services.football import get_football_service
from tests.live_alerts_db import KICKOFF, Football, add_sql
from tests.test_community import ADA, ANA, BEN, MO, as_user, db, football, realtime  # noqa: F401 (fixtures)

URL = "/api/v1/notifications/matches"
CLASICO = {"id": 501, "kickoff": "2026-12-28T20:00:00Z", "home": "Barça", "away": "Real Madrid", "competition": "La Liga"}


@pytest.fixture
def alerts(db, monkeypatch):  # noqa: F811
    add_sql(db)
    for module in (match_alerts, match_watches, live_watcher, notifications_router, moderation, jobs):
        monkeypatch.setattr(module, "supabase", db)
    return db


@pytest.fixture
def api(alerts, monkeypatch):
    fake = Football(monkeypatch)
    fake.game()
    app.dependency_overrides[get_football_service] = lambda: fake.svc
    yield fake
    app.dependency_overrides.clear()


def mine(user):
    return as_user(user).get(URL).json()


# -- the list ------------------------------------------------------------------------------------------------------
def test_adding_listing_and_removing(alerts, api):
    assert mine(ANA) == {"matches": [], "limit": 20}
    resp = as_user(ANA).put(f"{URL}/501")
    assert (resp.status_code, resp.json()) == (200, {"match": CLASICO})
    assert mine(ANA)["matches"] == [CLASICO] and mine(BEN)["matches"] == []
    assert as_user(ANA).put(f"{URL}/501").status_code == 200  # again changes nothing
    assert len(mine(ANA)["matches"]) == 1
    assert as_user(BEN).delete(f"{URL}/501").status_code == 204  # only their own
    assert len(mine(ANA)["matches"]) == 1
    assert as_user(ANA).delete(f"{URL}/501").status_code == 204
    assert mine(ANA)["matches"] == []


def test_what_the_browser_says_about_the_match_does_not_count(alerts, api):
    as_user(ANA).put(f"{URL}/501", json={"home": "Hackers FC", "kickoff": "2030-01-01T00:00:00Z"})
    assert mine(ANA)["matches"] == [CLASICO]


def test_a_match_a_page_has_just_shown_needs_no_request(alerts, api):
    asyncio.run(api.svc.matches(KICKOFF.date(), KICKOFF.date() + timedelta(days=6), None, None))
    api.asked.clear()
    assert as_user(ANA).put(f"{URL}/501").status_code == 200
    assert api.asked == []


def test_twenty_at_most(alerts, api):
    for i in range(20):
        api.game(1000 + i)
        assert as_user(ANA).put(f"{URL}/{1000 + i}").status_code == 200
    resp = as_user(ANA).put(f"{URL}/501")
    assert (resp.status_code, resp.json()["detail"]) == (409, "You can get alerts for up to 20 matches. Turn one off first.")
    assert as_user(ANA).put(f"{URL}/1003").status_code == 200  # one of the 20
    as_user(ANA).delete(f"{URL}/1003")
    assert as_user(ANA).put(f"{URL}/501").status_code == 200


def test_a_match_that_is_over_that_does_not_exist_or_no_answer(alerts, api):
    api.is_now("FINISHED", 1, 0)
    assert as_user(ANA).put(f"{URL}/501").status_code == 410
    assert as_user(ANA).put(f"{URL}/999").status_code == 404
    api.down = 429
    assert as_user(ANA).put(f"{URL}/998").status_code == 503
    for bad in ("0", "-1", "abc", str(2**63)):
        assert as_user(ANA).put(f"{URL}/{bad}").status_code == 422
    assert mine(ANA)["matches"] == []


def test_signed_out(alerts, api):
    app.dependency_overrides.pop(get_current_user, None)
    client = TestClient(app)
    assert {client.get(URL).status_code, client.put(f"{URL}/501").status_code, client.delete(f"{URL}/501").status_code} <= {401, 403}


def test_without_the_sql_it_is_a_clear_answer(alerts, api):
    alerts.fail = 'relation "match_watches" does not exist'
    for resp in (as_user(ANA).get(URL), as_user(ANA).put(f"{URL}/501"), as_user(ANA).delete(f"{URL}/501")):
        assert resp.status_code == 503 and "relation" not in resp.text


def test_no_user_id_in_the_answers(alerts, api):
    as_user(ANA).put(f"{URL}/501")
    assert ANA["id"] not in as_user(ANA).get(URL).text


def test_deleting_the_account_deletes_the_list():
    assert ("match_watches", "user_id") in profiles.USER_TABLES


# -- moved, and never played -----------------------------------------------------------------------------------
async def no_pause():
    return None


def drop_old(api):
    asyncio.run(match_watches.drop_old(api.svc, api.now, no_pause))


def test_seven_days_after_the_kick_off_it_is_dropped(alerts, api):
    as_user(ANA).put(f"{URL}/501")
    api.is_now("POSTPONED")
    api.now = KICKOFF + timedelta(days=6, hours=23)
    drop_old(api)
    assert len(mine(ANA)["matches"]) == 1
    api.now = KICKOFF + timedelta(days=7, hours=1)
    api.down = 500
    drop_old(api)
    assert len(mine(ANA)["matches"]) == 1  # it doesn't know yet whether there is a new date
    api.down = False
    drop_old(api)
    assert mine(ANA)["matches"] == []


def test_unless_it_has_a_new_date(alerts, api):
    as_user(ANA).put(f"{URL}/501")
    api.game(501, kickoff=KICKOFF + timedelta(days=30))
    api.now = KICKOFF + timedelta(days=8)
    drop_old(api)
    assert mine(ANA)["matches"] == [{**CLASICO, "kickoff": "2027-01-27T20:00:00Z"}]


def test_a_match_the_football_data_no_longer_knows_is_dropped(alerts, api):
    as_user(ANA).put(f"{URL}/501")
    api.games.clear()
    api.now = KICKOFF + timedelta(days=8)
    drop_old(api)  # it was in the cache: that looks like no answer
    assert len(mine(ANA)["matches"]) == 1
    api.now = KICKOFF + timedelta(days=15)
    drop_old(api)
    assert mine(ANA)["matches"] == []


def test_a_few_a_day_so_that_the_requests_stay_few(alerts, api):
    for i in range(9):
        api.game(1000 + i, status="POSTPONED")
        as_user(ANA).put(f"{URL}/{1000 + i}")
    api.now = KICKOFF + timedelta(days=8)
    api.asked.clear()
    drop_old(api)
    assert len(api.asked) == 5 and len(mine(ANA)["matches"]) == 4


# -- /admin --------------------------------------------------------------------------------------------------------
SWITCH = "/api/v1/admin/live-alerts"


def the_job():
    body = as_user(ADA).get("/api/v1/admin/jobs").json()
    return body["live_alerts"], next(j for j in body["jobs"] if j["name"] == "live_watcher")


def test_the_job_on_the_panel(alerts, monkeypatch):
    monkeypatch.setattr("app.routers.admin.watcher_enabled", lambda: True)
    on, job = the_job()
    assert (on, job["label"], job["state"]) == (True, "Live watcher", "never")
    at = datetime(2026, 12, 28, 20, 30, tzinfo=timezone.utc)
    jobs.record(jobs.LIVE_WATCHER, "ok", "2 matches are live. 5 goals sent in the last 24 hours.", at)
    _, job = the_job()
    assert (job["state"], job["detail"], job["at"]) == ("ok", "2 matches are live. 5 goals sent in the last 24 hours.", at.isoformat())
    assert as_user(ADA).put(SWITCH, json={"on": False}).json() == {"on": False}
    on, job = the_job()
    assert (on, job["state"], job["detail"], job["at"]) == (False, "off", "Alerts for goals, red cards and countdowns are switched off for everyone.", at.isoformat())
    monkeypatch.setattr("app.routers.admin.watcher_enabled", lambda: False)
    assert the_job()[1]["state"] == "off"


def test_the_switch_is_logged_once(alerts):
    for on in (False, False, True, True):
        assert as_user(ADA).put(SWITCH, json={"on": on}).json() == {"on": on}
        assert match_alerts.is_on() is on
    assert [e["action"] for e in alerts.tables["moderation_log"]] == ["live_alerts_off", "live_alerts_on"]
    assert "live_alerts_off" in as_user(ADA).get("/api/v1/admin/moderation-log").text


def test_only_admins_and_only_yes_or_no(alerts):
    for user in (ANA, MO):
        assert as_user(user).put(SWITCH, json={"on": False}).status_code == 403
    for bad in ({}, {"on": None}, {"on": "off"}, {"on": 0}, {"on": True, "x": 1}):
        assert as_user(ADA).put(SWITCH, json=bad).status_code == 422
    assert match_alerts.is_on()


def test_someone_who_is_no_admin_any_more(alerts, monkeypatch):
    monkeypatch.setattr("app.services.roles.account", lambda uid: {"app_metadata": {}})
    assert as_user(ADA).put(SWITCH, json={"on": False}).status_code == 403
    assert match_alerts.is_on()


def test_a_database_error_is_no_change(alerts):
    alerts.fail = "connection to 10.0.0.1 lost"
    resp = as_user(ADA).put(SWITCH, json={"on": False})
    assert resp.status_code == 503 and "10.0.0.1" not in resp.text


# -- settings ------------------------------------------------------------------------------------------------------
def test_the_two_new_settings_are_on_by_default(alerts):
    prefs = as_user(ANA).get("/api/v1/notifications/preferences").json()["prefs"]
    assert prefs["goal"] is prefs["countdown"] is prefs["result"] is True
    saved = as_user(ANA).put("/api/v1/notifications/preferences", json={"prefs": {"goal": False}}).json()["prefs"]
    assert (saved["goal"], saved["countdown"], saved["result"]) == (False, True, True)
