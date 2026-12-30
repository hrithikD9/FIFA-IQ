"""The weekly email's routes: the question and the setting, the links that work without signing in, and the box on /admin."""

import logging
import time
from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.core.demo import demo_mode
from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.routers import weekly_email as router
from app.routers import weekly_email_admin
from app.services import brevo, club_pictures, jobs, moderation, roles, weekly_choices, weekly_email, weekly_facts
from app.services.api_cache import ApiCache
from app.services.football import FootballService
from tests.fake_supabase import FakeQuery, FakeSupabase
from tests.weekly_db import BARCA, VALENCIA, Bucket, PretendBrevo, Season, add_person, add_sql, match, now, switch_on

URL, LINK, CLICK, ADMIN = "/api/v1/email", "/api/v1/email/link", "/api/v1/email/one-click", "/api/v1/admin/weekly-email"


class Site:
    def __init__(self, monkeypatch):
        self.db, self.season, self.brevo, self.kept = add_sql(FakeSupabase()), Season(), PretendBrevo(), None
        self.bucket = Bucket(self.db)
        soon = time.strftime("%Y-%m-%dT20:00:00Z", time.gmtime(time.time() + 3 * 86400))
        self.season.matches["PD"].append(match(9, BARCA, VALENCIA, soon))
        self.reader, self.other, self.admin = (add_person(self.db, n) for n in (1, 2, 3))
        accounts = {p["id"]: p for p in self.db.tables["people"]}
        self.club = {"id": 81, "name": "FC Barcelona", "league": "Primera Division"}

        def account(user_id):
            meta = {"favorites": {"club": self.club}} if self.club else {}
            role = {"role": "admin"} if user_id == self.admin else {}
            return {"id": user_id, "email": accounts[user_id]["email"], "user_metadata": meta, "app_metadata": role}

        self.account = account
        for module in (weekly_choices, weekly_facts, club_pictures, moderation, admin_router):
            monkeypatch.setattr(module, "supabase", self.db)
        monkeypatch.setattr(roles, "account", lambda user_id: account(user_id))
        monkeypatch.setattr(weekly_facts, "SPACING", 0)
        for name in ("_saves", "_wrong_all"):
            monkeypatch.setattr(router, name, RateLimiter(1000, 60))
        monkeypatch.setattr(router, "_wrong", RateLimiter(10, 600))
        monkeypatch.setenv("BREVO_API_KEY", "key")

        async def draw(*_):
            return b"\x89PNG"

        monkeypatch.setattr(club_pictures, "draw", draw)
        svc = FootballService(ApiCache(), SimpleNamespace(name="football_data", get=self.season.get), None)
        monkeypatch.setattr(weekly_email, "_mailer", weekly_email.Mailer(svc, brevo.Brevo(httpx.MockTransport(self.brevo))))

    def as_(self, user_id):
        app.dependency_overrides[get_current_user] = lambda: self.account(user_id)
        return TestClient(app)

    def choice(self, user_id):
        return next((c for c in self.db.tables["email_choices"] if c["user_id"] == user_id), None)

    def token(self, frequency="weekly"):
        assert self.as_(self.reader).put(URL, json={"frequency": frequency, "place": "settings", "time_zone": "Asia/Dhaka"}).status_code == 200
        return self.choice(self.reader)["token"]


@pytest.fixture
def site(monkeypatch):
    yield Site(monkeypatch)
    app.dependency_overrides.clear()


ASKED = {"available": True, "ask": True, "frequency": "off"}
HIDDEN = {"available": False, "ask": False, "frequency": "off"}


# -- the question and the setting -------------------------------------------------------------------------------------------
def test_nobody_is_asked_while_it_is_switched_off(site):
    assert site.as_(site.reader).get(URL).json() == HIDDEN
    switch_on(site.db)
    assert site.as_(site.reader).get(URL).json() == ASKED


@pytest.mark.parametrize("answer, place, then", [("weekly", "dashboard", "weekly"), ("off", "dashboard", "off"), ("off", "welcome", "off"), ("weekly", "welcome", "weekly")])
def test_the_question_is_asked_once_and_the_answer_is_kept(site, answer, place, then):
    switch_on(site.db)
    api = site.as_(site.reader)
    assert api.put(URL, json={"frequency": answer, "place": place, "time_zone": "Europe/Rome"}).json() == {"frequency": then}
    assert api.get(URL).json() == {"available": True, "ask": False, "frequency": then}
    assert site.as_(site.other).get(URL).json() == ASKED  # someone else still is
    mine = site.choice(site.reader)
    if answer == "weekly":
        assert (mine["consent_place"], mine["time_zone"]) == (place, "Europe/Rome") and mine["consent_at"]
    else:
        assert mine["consent_at"] is None


def test_no_thanks_on_one_device_doesnt_stop_what_was_switched_on_on_another(site):
    switch_on(site.db)
    site.token("monthly")
    assert site.as_(site.reader).put(URL, json={"frequency": "off", "place": "dashboard", "time_zone": "UTC"}).json() == {"frequency": "monthly"}


def test_the_time_zone_is_refreshed_with_the_settings_and_a_wrong_one_is_utc(site):
    switch_on(site.db)
    site.token()
    assert site.choice(site.reader)["time_zone"] == "Asia/Dhaka"
    for sent, saved in (("America/New_York", "America/New_York"), ("Mars/Olympus", "UTC"), ("'; drop table", "UTC")):
        site.as_(site.reader).put(URL, json={"frequency": "weekly", "place": "settings", "time_zone": sent})
        assert site.choice(site.reader)["time_zone"] == saved


@pytest.mark.parametrize("body", [
    {"frequency": "daily", "place": "settings"}, {"frequency": "weekly"}, {"frequency": "weekly", "place": "link"}, {"frequency": "weekly", "place": "settings", "user_id": "x"},
    {"frequency": "weekly", "place": "settings", "time_zone": "x" * 65}, {"frequency": None, "place": "settings"}, {},
])  # fmt: skip
def test_other_answers_are_refused(site, body):
    assert site.as_(site.reader).put(URL, json=body).status_code == 422 and not site.db.tables["email_choices"]


def test_someone_who_gets_it_can_still_stop_it_while_it_is_switched_off(site):
    site.token()
    assert site.as_(site.reader).get(URL).json() == {"available": True, "ask": False, "frequency": "weekly"}


def test_without_signing_in_there_is_no_setting(site):
    app.dependency_overrides.clear()
    assert TestClient(app).get(URL).status_code == 401 == TestClient(app).put(URL, json={"frequency": "weekly", "place": "settings"}).status_code


def test_too_many_changes(site, monkeypatch):
    monkeypatch.setattr(router, "_saves", RateLimiter(2, 60))
    codes = [site.as_(site.reader).put(URL, json={"frequency": "weekly", "place": "settings"}).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


# -- before the SQL, without the key, in the demo --------------------------------------------------------------------------------
def test_before_the_sql_was_run(site, monkeypatch):
    switch_on(site.db)
    for name in [name for name in site.db.functions if name.startswith("email_")]:
        del site.db.functions[name]
    real = FakeQuery.execute

    def execute(query):
        if query.name.startswith("email_"):
            raise APIError({"message": "no table", "code": "PGRST205", "details": None, "hint": None})
        return real(query)

    monkeypatch.setattr(FakeQuery, "execute", execute)
    assert site.as_(site.reader).get(URL).json() == HIDDEN
    assert site.as_(site.reader).put(URL, json={"frequency": "weekly", "place": "settings"}).status_code == 503
    assert TestClient(app).post(LINK, json={"token": "ab" * 32, "what": "off"}).status_code == 404
    api = site.as_(site.admin)
    seen = api.get(ADMIN).json()
    assert (seen["ready"], seen["sql"], seen["file"]) == (True, False, "backend/supabase_weekly_email.sql")
    del site.db.tables["notifier_state"]
    for answer in (api.put(ADMIN, json={"on": True}), api.post(f"{ADMIN}/test", json={})):
        assert answer.status_code == 503 and answer.json()["detail"] == "Run backend/supabase_weekly_email.sql in Supabase."
    assert weekly_choices.state()["on"] is False and not site.brevo.mails


@pytest.mark.parametrize("why", ["key", "demo"])
def test_without_the_key_or_in_the_demo_everything_is_hidden(site, monkeypatch, why):
    switch_on(site.db)
    if why == "key":
        monkeypatch.setenv("BREVO_API_KEY", " ")
    else:
        monkeypatch.setenv("DEMO_MODE", "1")
        assert demo_mode()
    assert site.as_(site.reader).get(URL).json() == HIDDEN
    api = site.as_(site.admin)
    assert api.get(ADMIN).json() == {"ready": False}
    assert api.post(f"{ADMIN}/test", json={}).status_code == 503 == api.get(f"{ADMIN}/preview").status_code
    assert "Weekly email" not in api.get("/api/v1/admin/jobs").text


# -- the links in the email ---------------------------------------------------------------------------------------------------------
def test_unsubscribe_monthly_and_back_without_signing_in(site):
    token = site.token()
    app.dependency_overrides.clear()
    api = TestClient(app)

    def use(what):
        return api.post(LINK, json={"token": token, "what": what}).json()

    assert [use("off"), use("off"), use("back")] == [{"frequency": "off"}, {"frequency": "off"}, {"frequency": "weekly"}]
    assert [use("monthly"), use("off"), use("back")] == [{"frequency": "monthly"}, {"frequency": "off"}, {"frequency": "monthly"}]
    assert site.choice(site.reader)["consent_place"] == "link" and site.choice(site.reader)["time_zone"] == "Asia/Dhaka"


def test_a_wrong_token_gets_always_the_same_answer(site):
    site.token()
    api = TestClient(app)
    answers = [api.post(LINK, json={"token": token, "what": what}) for token, what in (("ab" * 32, "off"), ("ab" * 32, "back"), ("x", "off"), ("", "monthly"), ("AB" * 32, "off"), ("' or 1=1", "off"))]
    assert {(a.status_code, a.text) for a in answers} == {(404, answers[0].text)}
    assert "account" not in answers[0].text and api.post(f"{CLICK}/{'ab' * 32}").json() == {"ok": True}


def test_after_ten_wrong_tokens_a_visitor_has_to_wait_and_others_dont(site):
    token = site.token()
    api = TestClient(app)

    def use(code, who):
        return api.post(LINK, json={"token": code, "what": "off"}, headers={"X-Forwarded-For": who}).status_code

    assert [use(token, "1.1.1.1") for _ in range(20)] == [200] * 20  # only wrong ones count
    assert [use("cd" * 32, "1.1.1.1") for _ in range(12)] == [404] * 10 + [429] * 2
    assert use(token, "1.1.1.1") == 429 and use(token, "2.2.2.2") == 200


def test_the_unsubscribe_button_of_mail_programs(site):
    """RFC 8058: a POST without cookies or a sign-in, and a GET changes nothing."""
    token = site.token()
    app.dependency_overrides.clear()
    api = TestClient(app, follow_redirects=False)
    page = api.get(f"{CLICK}/{token}")
    assert page.status_code == 303 and page.headers["location"] == f"https://fifa-iq.vercel.app/weekly-email#off={token}"
    assert api.get(f"{CLICK}/wrong").headers["location"] == "https://fifa-iq.vercel.app/profile?tab=notifications"
    assert site.choice(site.reader)["frequency"] == "weekly"
    assert api.post(f"{CLICK}/{token}", data={"List-Unsubscribe": "One-Click"}).json() == {"ok": True}
    assert site.choice(site.reader)["frequency"] == "off"


def test_the_headers_lead_to_that_route(site, monkeypatch):
    token = "ab" * 32
    assert weekly_email.headers(token) == {}  # not on the server: there is no address to give
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://api.example/")
    assert weekly_email.headers(token) == {"List-Unsubscribe": f"<https://api.example{CLICK}/{token}>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}


def test_the_token_isnt_in_the_access_log(caplog):
    token = "ab" * 32
    with caplog.at_level(logging.INFO, logger="uvicorn.access"):
        for path in (f"{CLICK}/{token}", f"{CLICK}/{token}?x={token}", f"{URL}?x=1"):  # as uvicorn writes it
            logging.getLogger("uvicorn.access").info('%s - "%s %s HTTP/%s" %d', "1.1.1.1:1", "POST", path, "1.1", 200)
    lines = [record.getMessage() for record in caplog.records]
    assert not any(token[:8] in line.split("?")[0] for line in lines) and "/one-click/***" in lines[0] and "?x=1" in lines[2]


# -- /admin -------------------------------------------------------------------------------------------------------------------------------
def test_only_admins(site):
    for user in (site.reader, site.other):
        api = site.as_(user)
        assert {api.get(ADMIN).status_code, api.put(ADMIN, json={"on": True}).status_code, api.post(f"{ADMIN}/test", json={}).status_code, api.get(f"{ADMIN}/preview").status_code} == {403}
    app.dependency_overrides.clear()
    api = TestClient(app)
    assert {api.get(ADMIN).status_code, api.put(ADMIN, json={"on": True}).status_code, api.post(f"{ADMIN}/test", json={}).status_code, api.get(f"{ADMIN}/preview").status_code} == {401}
    assert not site.brevo.mails and weekly_choices.state()["on"] is False


def test_a_moderator_or_a_former_admin_cant_switch_it(site, monkeypatch):
    api = site.as_(site.admin)
    monkeypatch.setattr(roles, "account", lambda user_id: {"id": user_id, "app_metadata": {"role": "moderator"}})  # what the database says now
    assert api.put(ADMIN, json={"on": True}).status_code == 403 and weekly_choices.state()["on"] is False


def test_the_switch_is_off_at_first_and_each_change_is_logged(site):
    api = site.as_(site.admin)
    seen = api.get(ADMIN).json()
    assert (seen["on"], seen["problem"], seen["weekly"], seen["day"], seen["most"]) == (False, None, 0, 0, 240)
    for on in (True, True, False):
        assert api.put(ADMIN, json={"on": on}).json() == {"on": on} and api.get(ADMIN).json()["on"] is on
    assert [r["action"] for r in site.db.tables["moderation_log"]] == ["weekly_email_on", "weekly_email_off"]
    assert api.put(ADMIN, json={"on": "yes"}).status_code == 422


@pytest.mark.parametrize("at, monday", [("2027-01-10T12:00", "2027-01-11"), ("2027-01-11T07:59", "2027-01-11"), ("2027-01-11T08:00", "2027-01-18"), ("2027-01-13T00:00", "2027-01-18")])
def test_the_next_date(at, monday):
    assert weekly_email_admin._next_monday(datetime.fromisoformat(at).replace(tzinfo=timezone.utc)) == monday


def test_no_address_or_token_in_any_answer_or_in_the_log(site):
    switch_on(site.db)
    token = site.token()
    api = site.as_(site.admin)
    seen = "".join(a.text for a in (api.get(ADMIN), api.post(f"{ADMIN}/test", json={}), api.get(f"{ADMIN}/preview"), api.get("/api/v1/admin/jobs"), site.as_(site.reader).get(URL)))
    admins = site.choice(site.admin)["token"]
    assert len(site.brevo.mails) == 1 and not [s for s in (token, admins, "@x.io", site.reader) if s in seen + str(site.db.tables.get("moderation_log"))]


def test_a_test_goes_only_to_the_admin_also_while_it_is_off_and_counts(site):
    site.token()
    api = site.as_(site.admin)
    assert api.post(f"{ADMIN}/test", json={"time_zone": "Asia/Dhaka"}).json() == {"result": "sent"}
    assert site.brevo.to == ["reader3@x.io"] and api.get(ADMIN).json()["day"] == 1
    again = api.post(f"{ADMIN}/test", json={})
    assert (again.status_code, again.json()["detail"]) == (429, "Wait a minute between two tests.") and len(site.brevo.mails) == 1
    assert site.choice(site.admin)["frequency"] == "off"  # a test isn't a yes
    assert api.post(f"{ADMIN}/test", json={"to": "x@x.io"}).status_code == 422
    link = site.brevo.mails[0]["textContent"].split("#off=")[1].split()[0]
    assert link == site.choice(site.admin)["token"]


def test_a_test_doesnt_go_over_the_limit(site):
    site.db.tables["email_sends"] = [{"id": -n, "user_id": str(n), "period": "2027-01-11", "kind": "weekly", "state": "sent", "claimed_at": now().isoformat()} for n in range(240)]
    answer = site.as_(site.admin).post(f"{ADMIN}/test", json={})
    assert answer.status_code == 409 and "last 24 hours are used" in answer.json()["detail"] and not site.brevo.mails


def test_a_test_that_arrives_ends_a_stop_and_one_that_is_refused_starts_it(site):
    weekly_choices.stop("Brevo blocks this server’s IP address.", 3600)
    api = site.as_(site.admin)
    assert api.get(ADMIN).json()["problem"]["text"] == "Brevo blocks this server’s IP address."
    assert api.post(f"{ADMIN}/test", json={}).status_code == 200 and api.get(ADMIN).json()["problem"] is None
    site.db.tables["email_sends"].clear()
    site.brevo.answers[0] = 401
    refused = api.post(f"{ADMIN}/test", json={})
    assert refused.status_code == 502 and refused.json()["detail"].startswith("Brevo doesn’t accept the key.") and api.get(ADMIN).json()["problem"]["text"] == refused.json()["detail"]
    assert api.get(ADMIN).json()["day"] == 0  # it surely wasn't sent


def test_the_preview_is_the_same_email_and_nothing_is_sent(site):
    api = site.as_(site.admin)
    seen = api.get(f"{ADMIN}/preview", params={"time_zone": "Asia/Dhaka"}).json()
    assert not site.brevo.mails and not site.db.tables["email_sends"] and not site.db.tables["email_choices"]
    api.post(f"{ADMIN}/test", json={"time_zone": "Asia/Dhaka"})
    sent = site.brevo.mails[0]
    assert seen["subject"] == sent["subject"]
    token = site.choice(site.admin)["token"]
    assert seen["html"].replace("/profile?tab=notifications", "") == sent["htmlContent"].replace(f"/weekly-email#off={token}", "").replace(f"/weekly-email#monthly={token}", "")


def test_without_a_favourite_club_both_use_barca(site):
    site.club = None
    assert site.as_(site.admin).get(f"{ADMIN}/preview").json()["subject"].startswith("Barça’s week")


def test_when_there_is_nothing_to_say_or_to_load(site):
    site.club = {"id": 4444, "name": "FC Nowhere"}
    answer = site.as_(site.admin).get(f"{ADMIN}/preview")
    assert answer.status_code == 409 and "nothing to say about FC Nowhere" in answer.json()["detail"]
    site.season.down = {"*"}
    weekly_email._mailer.competitions = weekly_facts.Competitions(FootballService(ApiCache(), SimpleNamespace(name="football_data", get=site.season.get), None))
    assert site.as_(site.admin).get(f"{ADMIN}/preview").status_code == 503


def test_the_line_in_the_list_of_jobs(site):
    api = site.as_(site.admin)
    line = next(job for job in api.get("/api/v1/admin/jobs").json()["jobs"] if job["name"] == jobs.WEEKLY_EMAIL)
    assert line["label"] == "Weekly email"
