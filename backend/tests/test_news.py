"""News: loading, the 7 days, the pages' answers, the switch and hiding. All headlines are made up (news_data.py)."""

import asyncio
import gzip
import json
import logging
from datetime import timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.services import community, moderation, news, roles
from app.services.football import get_football_service
from tests.fake_supabase import FakeSupabase
from tests.news_data import BARCA, CITY, REAL, PretendEspn, feed, football, item, link

URL, ADMIN = "/api/v1/news", "/api/v1/admin/news"
ITEMS = [
    item("Barça winger Marlasca signs a new contract", 1, "He stays until 2030."), item("Barça beat Real Madrid", 2, "A night to remember."), item("Man City keeper sidelined", 3),
    item("Three players want a transfer", 4), item("Barça Women win the cup", 5), item("Weekend betting odds", 1), item("A quiet day in football", 30), item("Barça name their squad", 26, "All are fit."),
    item("Too old: Barça beat Atleti", 24 * 7 + 1),
]  # fmt: skip


def room(id, kind="general", state="open", last=100, **more):
    return {"id": id, "kind": kind, "state": state, "last_message_id": last, "club_id": None, "name": None, "ended_at": None, "kickoff": None, "members": 5, **more}


class Site:
    """The feed was last read 10 minutes ago and was empty then, so we know how old its headlines are. test_news_times.py has the other cases."""

    def __init__(self, monkeypatch, loaded=10):
        self.db, self.espn, self.visible_to, self.rooms = FakeSupabase(), PretendEspn(*ITEMS), "everyone", [room(1)]
        self.db.tables["chat_messages"] = []
        if loaded is not None:
            self.db.tables["notifier_state"] = [{"key": "news_seen", "value": {"ESPN": {"loaded": (news._now() - timedelta(minutes=loaded)).isoformat(), "seen": {}}}}]
        for module in (news, moderation, admin_router):
            monkeypatch.setattr(module, "supabase", self.db)
        monkeypatch.setattr(community, "visible_to", lambda: self.visible_to)
        monkeypatch.setattr(community, "all_rooms", lambda: self.rooms)
        monkeypatch.setattr(roles, "account", self.account)
        self.svc, self.clock = football(), 1000.0
        monkeypatch.setattr(news.time, "monotonic", lambda: self.clock)
        app.dependency_overrides[get_football_service] = lambda: self.svc
        self.restart()

    def account(self, user_id):
        return {"id": user_id, "app_metadata": {"role": "admin"} if user_id == "boss" else {}}

    def restart(self):
        news._news = self.desk = news.News(self.svc, self.espn.transport)

    def look(self, after=0):
        self.clock += after
        asyncio.run(self.desk.look())

    def as_(self, user=None):
        app.dependency_overrides.pop(get_current_user, None)
        if user:
            app.dependency_overrides[get_current_user] = lambda: self.account(user)
        return TestClient(app)

    def switch(self, on=True):
        assert self.as_("boss").put(ADMIN, json={"on": on}).json() == {"on": on}
        return self

    def get(self, path="", **params):
        response = self.as_().get(URL + path, params=params)
        assert response.status_code == 200, response.text
        return response.json()

    def hide_first(self):
        key = self.get()["items"][0]["id"]
        assert self.as_("boss").post(f"{ADMIN}/headlines/{key}/hide").status_code == 204
        return key

    def saved(self, key):
        return next((r["value"] for r in self.db.tables.get("notifier_state", []) if r["key"] == key), None)

    def log(self):
        return [r["action"] for r in self.db.tables.get("moderation_log", [])]

    def say(self, room_id, n, hours=0, **more):
        at = (news._now() - timedelta(hours=hours)).isoformat()
        self.db.tables["chat_messages"] += [{"id": len(self.db.tables["chat_messages"]) + i, "room_id": room_id, "user_id": "u", "hidden_at": None, "created_at": at, "body": "secret", **more} for i in range(n)]


@pytest.fixture
def site(monkeypatch):
    yield Site(monkeypatch)
    app.dependency_overrides.clear()


def titles(answer):
    return [i["title"] for i in answer["items"]]


# -- the switch --------------------------------------------------------------------------------------------------------------
def test_it_is_off_at_first_and_visitors_see_nothing_of_it(site):
    site.look()
    assert not site.espn.asked
    asyncio.run(site.desk.load())  # as an admin's "Load now"
    api = site.as_()
    assert api.get("/api/v1/status").json() == {"demo": False, "news": False}
    answers = [api.get(URL + path) for path in ("", "/home", f"/clubs/{BARCA}", "?show=club&club=81")]
    assert {(a.status_code, a.text) for a in answers} == {(404, '{"detail":"News isn’t available."}')}


def test_switched_on_guests_see_it_at_once_and_off_again(site):
    site.switch()
    assert site.as_().get("/api/v1/status").json() == {"demo": False, "news": True} and site.get()["items"] == []
    site.look()
    assert len(site.get()["items"]) == 7
    site.switch().switch(False)  # twice on is one change
    assert site.as_().get(URL).status_code == 404
    assert site.log() == ["news_on", "news_off"] and site.saved("news") == {"on": False}


def test_the_switch_is_still_on_after_a_restart(site):
    site.switch()
    site.restart()
    assert not news.is_on()  # not before it has been read
    site.look()
    assert news.is_on() and len(site.get()["items"]) == 7


def test_only_admins(site):
    for user, status in ((None, 401), ("someone", 403)):
        api = site.as_(user)
        for method, path, body in (("get", "", None), ("put", "", {"on": True}), ("post", "/load", None), ("post", f"/headlines/{'a' * 16}/hide", None)):
            assert api.request(method, ADMIN + path, json=body).status_code == status
    assert site.log() == [] and not site.espn.asked


def test_an_admin_who_lost_the_role_a_moment_ago(site, monkeypatch):
    monkeypatch.setattr(roles, "account", lambda user_id: {"id": user_id, "app_metadata": {}})
    assert site.as_("boss").put(ADMIN, json={"on": True}).status_code == 403 and not news.is_on() and site.log() == []


@pytest.mark.parametrize("body", [{}, {"on": "yes"}, {"on": 1}, {"on": True, "more": 1}])
def test_other_bodies_are_refused(site, body):
    assert site.as_("boss").put(ADMIN, json=body).status_code == 422


def test_if_it_cant_be_saved_nothing_changes(site):
    asyncio.run(site.desk.read())
    site.db.fail = "down"
    assert site.as_("boss").put(ADMIN, json={"on": True}).status_code == 503 and not news.is_on()


def test_demo_mode_has_no_news(site, monkeypatch):
    site.switch()
    monkeypatch.setenv("DEMO_MODE", "1")
    api = site.as_("boss")
    assert api.get(ADMIN).json() == {"ready": False} and api.put(ADMIN, json={"on": True}).status_code == 409
    assert api.get(URL).status_code == 404 and api.get("/api/v1/status").json() == {"demo": True, "news": False}
    asyncio.run(asyncio.wait_for(news.news_loop(site.svc), 1))  # it ends at once


# -- loading -----------------------------------------------------------------------------------------------------------------
def test_one_load_in_15_minutes_and_never_because_of_a_visitor(site):
    site.switch()
    for _ in range(31):
        site.look(60)
        for path in ("", "/home", f"/clubs/{BARCA}"):
            site.get(path)
    assert len(site.espn.asked) == 3


def test_a_source_that_is_down_keeps_what_was_there_for_7_days(site, monkeypatch):
    site.switch().look()
    now = news._now()
    for answer in (httpx.ConnectError("no"), 503, b"<html>"):
        site.espn.answer = answer
        site.look(900)
        assert len(site.get()["items"]) == 7
    shown = site.as_("boss").get(ADMIN).json()["sources"][0]
    assert shown["problem"] == "The answer wasn’t a feed." and (shown["headlines"], shown["left_out"]) == (9, 1)
    monkeypatch.setattr(news, "_now", lambda: now + timedelta(days=1))
    site.look(900)
    assert len(site.get()["items"]) == 7
    monkeypatch.setattr(news, "_now", lambda: now + timedelta(days=7) - timedelta(hours=3.5))
    site.clock += 60
    assert titles(site.get()) == ["Barça winger Marlasca signs a new contract", "Barça beat Real Madrid", "Man City keeper sidelined"]
    site.look()
    assert len(site.desk.items) == 3  # the others are gone from memory too
    monkeypatch.setattr(news, "_now", lambda: now + timedelta(days=9))
    site.look()
    assert not site.desk.items


def test_a_headline_that_left_the_feed_stays_and_a_changed_one_is_changed(site):
    site.espn.answer = feed(item("First", 2, url=link(1)), item("Second", 3, url=link(2)))
    site.switch().look()
    site.espn.answer = feed(item("First, corrected", 2, url=link(1)), item("Third", 1, url=link(3)))
    site.look(900)
    assert titles(site.get()) == ["Third", "First, corrected", "Second"]


def test_the_same_headline_with_two_links_is_there_once_and_can_be_hidden(site):
    twice = [item("Twice", 2, url=link(1)), item("Twice", 1, url=link(2)), item("Other", 1.5)]
    site.espn.answer = feed(*twice)
    site.switch().look()
    assert titles(site.get()) == ["Other", "Twice"]  # with the earlier time
    key = site.get()["items"][1]["id"]
    assert site.as_("boss").post(f"{ADMIN}/headlines/{key}/hide").status_code == 204
    for again in (twice, twice[::-1], twice[1:], twice[::2]):
        site.espn.answer = feed(*again)
        site.look(900)
        assert titles(site.get()) == ["Other"]


def test_after_a_restart_there_is_what_the_feed_has_then(site):
    site.switch().look()
    site.restart()
    site.espn.answer = feed(item("Only this", 1))
    site.look()
    assert titles(site.get()) == ["Only this"]


def test_no_text_is_saved_or_logged(site, caplog):
    caplog.set_level(logging.DEBUG)
    site.switch().look()
    site.hide_first()
    site.espn.answer = b"<rss>"
    site.look(900)
    everything = json.dumps({k: v for k, v in site.db.tables.items() if k != "chat_messages"}, ensure_ascii=False, default=str) + caplog.text
    assert "Marlasca" not in everything and "contract" not in everything and "story/_/id" not in everything
    assert set(site.db.tables) == {"chat_messages", "notifier_state", "moderation_log"}


def test_without_the_football_data_there_are_headlines_but_no_clubs(site):
    async def down():
        raise RuntimeError("no")

    site.svc.onboarding_catalog = down
    site.switch().look()
    assert len(site.get()["items"]) == 7 and site.get(show="club")["items"] == [] and site.get("/home")["club"] is None
    site.svc.onboarding_catalog = football().onboarding_catalog
    site.look(900)
    assert len(site.get(show="club")["items"]) == 3


def test_the_job_goes_on_after_a_crash(site, monkeypatch):
    looks = []

    async def look():
        looks.append(1)
        if len(looks) == 3:
            raise asyncio.CancelledError
        raise RuntimeError("no")

    monkeypatch.setattr(site.desk, "look", look)
    monkeypatch.setattr(news, "START_DELAY", 0)
    monkeypatch.setattr(news, "LOOK", 0)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(news.news_loop(site.svc))
    assert len(looks) == 3


# -- the pages -----------------------------------------------------------------------------------------------------------------
def test_the_list_and_its_filters(site):
    site.switch().look()
    every = site.get()
    assert titles(every) == ["Barça winger Marlasca signs a new contract", "Barça beat Real Madrid", "Man City keeper sidelined", "Three players want a transfer", "Barça Women win the cup", "Barça name their squad", "A quiet day in football"]
    first = every["items"][0]
    assert set(first) == {"id", "title", "source", "url", "at", "topic", "clubs"}  # not the summary: this page doesn't show it
    assert (first["source"], first["topic"], first["clubs"]) == ("ESPN", "transfers", [BARCA]) and first["url"].startswith("https://www.espn.com/")
    assert every["club"] == {"id": BARCA, "name": "Barça", "yours": False} and every["more"] is False
    assert titles(site.get(show="transfers")) == ["Barça winger Marlasca signs a new contract", "Three players want a transfer"]
    assert titles(site.get(show="matches")) == ["Barça beat Real Madrid"] and titles(site.get(show="injuries")) == ["Man City keeper sidelined"]
    assert titles(site.get(show="club")) == ["Barça winger Marlasca signs a new contract", "Barça beat Real Madrid", "Barça name their squad"]
    own = site.get(show="club", club=REAL)
    assert titles(own) == ["Barça beat Real Madrid"] and own["club"] == {"id": REAL, "name": "Real Madrid", "yours": True}
    assert site.get(club=999)["club"]["yours"] is False  # not in our team list
    assert site.as_().get(f"{URL}?show=everything").status_code == 422


def test_pages(site):
    site.espn.answer = feed(*(item(f"Number {n}", n / 10) for n in range(1, 46)))
    site.switch().look()
    pages = [site.get(page=n) for n in (1, 2, 3, 4)]
    assert [len(p["items"]) for p in pages] == [20, 20, 5, 0] and [p["more"] for p in pages] == [True, True, False, False]
    assert [t for p in pages for t in titles(p)] == [f"Number {n}" for n in range(1, 46)]
    assert ["trending" in p for p in pages] == [True, False, False, False]
    assert site.as_().get(f"{URL}?page=0").status_code == 422


def test_trending_is_about_the_last_24_hours(site):
    old = [item(f"Man City and Marlasca, part {n}", 30 + n) for n in range(5)]
    new = [item("Barça and Bayern talk", 1), item("Bayern and Real Madrid talk", 2), item("Real Madrid and Barça talk", 3), item("Barça Women and Bayern Women talk", 4)]
    site.espn.answer = feed(*old, *new)
    site.switch().look()
    assert {(t["name"], t["headlines"]) for t in site.get()["trending"]} == {("Barça", 2), ("Bayern", 2), ("Real Madrid", 2)}


def test_a_clubs_page_has_the_first_summary_and_not_the_womens_team(site):
    site.switch().look()
    answer = site.get(f"/clubs/{BARCA}")
    assert titles(answer) == ["Barça winger Marlasca signs a new contract", "Barça beat Real Madrid", "Barça name their squad"]
    assert [i.get("summary") for i in answer["items"]] == ["He stays until 2030.", None, None]
    assert site.get("/clubs/999") == {"items": [], "more": False}


def test_the_homepage(site):
    site.switch().look()
    home = site.get("/home", club=CITY)
    assert [i["title"] for i in home["club"]["items"]] == ["Man City keeper sidelined"] and home["club"]["yours"] is True
    assert [i["title"] for i in home["injuries"]] == ["Man City keeper sidelined"]  # the only one, so it is there too
    guest = site.get("/home")
    assert guest["club"]["name"] == "Barça" and len(guest["club"]["items"]) == 3
    assert [i["title"] for i in guest["transfers"]] == ["Three players want a transfer"]  # the other one is in the club's tile
    assert set(guest["transfers"][0]) == {"title", "source", "url", "at"}


# -- numbers from Community ------------------------------------------------------------------------------------------------------
def test_only_numbers_of_today_from_rooms_that_everybody_may_join(site, monkeypatch):
    noon = news._now().replace(hour=12, minute=0)
    monkeypatch.setattr(news, "_now", lambda: noon)
    teams = {"home": {"short_name": "Barça"}, "away": {"short_name": "Real Madrid"}}
    site.rooms = [room(1), room(2, "club", club_id=BARCA), room(3, "match", about=teams), room(4, "club", "closed", club_id=REAL), room(5, "club", club_id=CITY, last=None), room(6, "club", name="Made Up FC")]
    for number, n in ((1, 48), (2, 12), (3, 7), (4, 99), (6, 1)):
        site.say(number, n)
    site.say(1, 5, hours=13)  # yesterday
    site.say(1, 3, hidden_at="2026-01-01")
    site.say(1, 2, user_id=None)  # by the app itself
    site.switch().look()
    assert site.get("/home")["community"] == [
        {"room": 1, "name": "General", "messages": 48}, {"room": 2, "name": "Barça", "messages": 12}, {"room": 3, "name": "Barça vs Real Madrid", "messages": 7}, {"room": 6, "name": "Made Up FC", "messages": 1},
    ]  # fmt: skip
    assert "secret" not in json.dumps(site.get("/home"))
    monkeypatch.setattr(news, "_now", lambda: noon + timedelta(hours=13))  # the next day: until it is counted again there is nothing
    site.clock += 60
    assert site.get("/home")["community"] == []


@pytest.mark.parametrize("who", ["admins", "moderators"])
def test_nothing_from_community_while_not_everyone_can_see_it(site, who):
    site.say(1, 5)
    site.visible_to = who
    site.switch().look()
    assert site.get("/home")["community"] == []


def test_community_can_fail_alone(site, monkeypatch):
    monkeypatch.setattr(community, "visible_to", lambda: 1 / 0)
    site.switch().look()
    assert site.get("/home")["community"] == [] and site.get("/home")["transfers"]


# -- /admin -------------------------------------------------------------------------------------------------------------------------
def test_an_admin_can_check_the_headlines_while_it_is_off(site):
    api = site.as_("boss")
    empty = api.get(ADMIN).json()
    assert (empty["ready"], empty["on"], empty["latest"]) == (True, False, []) and empty["sources"][0] == {"name": "ESPN", "at": None, "headlines": 0, "left_out": 0, "zone": None, "problem": None}
    assert api.post(f"{ADMIN}/load").json() == {"loaded": True}
    panel = api.get(ADMIN).json()
    assert panel["shown"] == 7 and panel["latest"][0]["title"] == "Barça winger Marlasca signs a new contract" and panel["latest"][0]["clubs"] == ["Barça"]
    assert (panel["sources"][0]["headlines"], panel["sources"][0]["left_out"]) == (9, 1) and panel["sources"][0]["at"]
    again = api.post(f"{ADMIN}/load")
    assert (again.status_code, again.json()["detail"]) == (429, "It was loaded a moment ago. Wait a minute.") and len(site.espn.asked) == 1
    site.clock += 61
    assert api.post(f"{ADMIN}/load").status_code == 200


def test_the_panel_shows_20(site):
    site.espn.answer = feed(*(item(f"Number {n}", n) for n in range(1, 31)))
    asyncio.run(site.desk.load())
    panel = site.as_("boss").get(ADMIN).json()
    assert len(panel["latest"]) == 20 and panel["shown"] == 30


def test_a_hidden_headline_is_gone_everywhere_and_stays_so(site):
    site.switch().look()
    key = site.hide_first()

    def nowhere():
        answers = [site.get(), site.get(show="club"), site.get(show="transfers"), site.get("/home"), site.get(f"/clubs/{BARCA}"), site.as_("boss").get(ADMIN).json()]
        assert "Marlasca signs" not in json.dumps(answers)

    nowhere()
    site.look(900)  # it is still in the feed
    nowhere()
    site.restart()
    site.look()
    nowhere()
    assert list(site.saved("news_hidden")) == [key] and site.log() == ["news_on", "news_hide"]
    assert site.as_("boss").post(f"{ADMIN}/headlines/{key}/hide").status_code == 404
    assert site.as_("boss").post(f"{ADMIN}/headlines/{'0' * 16}/hide").status_code == 404
    assert site.as_("boss").post(f"{ADMIN}/headlines/NOT-AN-ID/hide").status_code == 422


def test_hidden_ids_are_forgotten_after_7_days(site, monkeypatch):
    site.switch().look()
    site.hide_first()
    now = news._now()
    monkeypatch.setattr(news, "_now", lambda: now + timedelta(days=6.9))
    site.look()
    assert len(site.saved("news_hidden")) == 1
    monkeypatch.setattr(news, "_now", lambda: now + timedelta(days=7.1))
    site.look()
    assert site.saved("news_hidden") == {} and site.desk.hidden == {}


# -- how it is sent ------------------------------------------------------------------------------------------------------------------
def test_etag_and_compression(site):
    site.switch().look()
    api = site.as_()
    plain = api.get(URL, headers={"Accept-Encoding": "identity"})
    small = api.get(URL, headers={"Accept-Encoding": "br, gzip;q=0.8"})
    assert "Content-Encoding" not in plain.headers and small.headers["Content-Encoding"] == "gzip" and small.json() == plain.json()
    assert "Content-Encoding" not in api.get(URL, headers={"Accept-Encoding": "gzip;q=0"}).headers
    assert small.headers["Cache-Control"] == "no-cache" and "Accept-Encoding" in small.headers["Vary"]
    tag = small.headers["ETag"]
    for known in (tag, tag.removeprefix("W/"), f'"x", {tag}'):
        same = api.get(URL, headers={"If-None-Match": known})
        assert (same.status_code, same.content, same.headers["ETag"]) == (304, b"", tag)
    site.clock += 61  # made again, but nothing has changed
    assert api.get(URL, headers={"If-None-Match": tag}).status_code == 304
    site.espn.answer = feed(item("Something new", 0.1))
    site.look(900)
    assert api.get(URL, headers={"If-None-Match": tag}).status_code == 200


def test_the_etag_works_from_our_site(site):
    site.switch()
    ours = {"Origin": "http://localhost:5173"}
    tag = site.as_().get(URL, headers=ours).headers["ETag"]
    same = site.as_().get(URL, headers={**ours, "If-None-Match": tag})
    assert same.status_code == 304 and same.headers["Access-Control-Allow-Origin"] == ours["Origin"] and "Origin" in same.headers["Vary"]


def test_answers_come_from_memory_and_their_number_has_a_limit(site, monkeypatch):
    site.switch().look()
    site.db.fail, community.all_rooms, site.espn.answer = "down", None, RuntimeError("asked")
    made = []
    real = gzip.compress
    monkeypatch.setattr(news.gzip, "compress", lambda *a, **k: made.append(1) or real(*a, **k))
    for _ in range(50):
        site.get()
        site.get("/home", club=123456 + len(made))  # clubs we don't know share the featured one's
    assert len(made) == 2
    monkeypatch.setattr(news, "MOST_ANSWERS", 3)
    for page in range(1, 30):
        site.get(page=page)
    assert len(site.desk._made.made) == 3


def test_the_homepage_part_is_small(site):
    long = "A made-up headline that is as long as the longest ones are, with {} and about {} words in it"
    words = ["a transfer", "a late winner", "an injury", "Barça"]
    site.espn.answer = feed(*(item(long.format(words[n % 4], n), n / 5, "Summary. " * 30) for n in range(1, 60)))
    site.rooms = [room(n, "club", club_id=c) for n, c in enumerate((BARCA, REAL, CITY, 5), 1)]
    for n in range(1, 5):
        site.say(n, n)
    site.switch().look()
    full = site.as_().get(f"{URL}/home", headers={"Accept-Encoding": "identity"}).content
    answer = json.loads(full)
    assert [len(answer[k]) for k in ("match", "transfers", "injuries")] == [4, 4, 4] and len(answer["club"]["items"]) == 4
    assert len(full) < 5000 and len(gzip.compress(full)) < 1500
