"""How old a headline is. ESPN writes new times into its feed when it puts it in order, so only the earliest one we saw counts, and none at all
for headlines that were new to us after a long time without a load. The clock really moves here. All headlines are made up."""

import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest

from app.main import app
from app.services import news, news_feed
from tests import news_data
from tests.news_data import BARCA, feed, link
from tests.test_news import ADMIN, Site, titles

NAMES = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliett"]


def item(title, hours, **more):
    """So many hours old when the feed is read."""
    return lambda: news_data.item(title, hours, **more)


class Clock:
    """The time for the news, the feed and the pretend ESPN alike."""

    def __init__(self, monkeypatch):
        clock, self.ahead = self, timedelta()

        class Moved(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime.now(tz) + clock.ahead

        for module in (news, news_feed, news_data):
            monkeypatch.setattr(module, "datetime", Moved)


@pytest.fixture
def world(monkeypatch):
    """`world(None)`: this server has never loaded the feed."""
    clock = Clock(monkeypatch)

    def start(loaded=None):
        site = Site(monkeypatch, loaded)

        def after(hours, *items):
            """So much later the job looks again, and the feed has these items. Without any: it has what it had."""
            clock.ahead += timedelta(hours=hours)
            if items:
                site.espn.answer = feed(*(make() for make in items))
            site.look(max(hours * 3600, 0))

        real, site.after, site.writes = news._write, after, []

        def write(key, value):
            if key == "news_seen":
                site.writes.append(json.loads(json.dumps(value["ESPN"]["seen"])))
            return real(key, value)

        monkeypatch.setattr(news, "_write", write)
        return site

    yield start
    app.dependency_overrides.clear()


def ages(site, **params):
    """{title: hours old, or None}, in the order of the page."""
    now = datetime.now(timezone.utc)
    ahead = news.datetime.now(timezone.utc) - now
    return {i["title"]: i["at"] and round((now + ahead - datetime.fromisoformat(i["at"])).total_seconds() / 3600, 1) for i in site.get(**params)["items"]}


def ten(hours):
    """Ten headlines with the same second."""
    return [item(name, hours, url=link(n)) for n, name in enumerate(NAMES)]


# -- when we can't know it ------------------------------------------------------------------------------------------
def test_the_first_load_ever_has_no_ages_and_the_feeds_order(world):
    site = world().switch()
    site.after(0, *ten(0.1))
    assert ages(site) == dict.fromkeys(NAMES) and list(ages(site)) == NAMES
    assert all(i["at"] is None for i in site.get("/home", club=BARCA)["match"])
    saved = site.saved("news_seen")["ESPN"]
    assert len(saved["seen"]) == 10 and all(was["unknown"] is True and was["at"] for was in saved["seen"].values())


def test_they_stay_without_an_age_and_new_ones_with_an_age_come_first(world):
    site = world().switch()
    site.after(0, *ten(0.1))
    site.after(0.3, item("New", 0.1, url=link("a")), *ten(0), item("Also new", 0.2, url=link("b")))
    assert ages(site) == {"New": 0.1, "Also new": 0.2, **dict.fromkeys(NAMES)}
    assert list(ages(site)) == ["New", "Also new", *NAMES]
    site.restart()
    site.after(0.3, *ten(0), item("New", 0, url=link("a")))
    assert list(ages(site).items())[:2] == [("New", 0.4), ("Alpha", None)]


def test_those_without_an_age_follow_the_feeds_newest_order(world):
    site = world().switch()
    site.after(0, *ten(1))
    site.after(0.3, *reversed(ten(1)[2:]))
    assert list(ages(site)) == [*reversed(NAMES[2:]), "Alpha", "Bravo"]  # the two that left the feed are last


@pytest.mark.parametrize("hours, known", [(1.9, True), (2.1, False)])
@pytest.mark.parametrize("restart", [False, True])
def test_two_hours_without_a_good_load(world, hours, known, restart):
    site = world().switch()
    site.after(0, *ten(1))
    site.espn.answer = 503
    site.after(hours / 2)
    if restart:
        site.restart()
    site.after(hours / 2, *ten(0), item("New", 0.5, url=link("a")))
    assert ages(site)["New"] == (0.5 if known else None)


def test_switched_off_for_a_day_and_on_again(world):
    site = world(10).switch()
    site.after(0, item("Before", 1, url=link(1)))
    site.switch(False)
    site.after(12)
    site.after(12, item("Before", 0, url=link(1)), item("In between", 0, url=link(2)))
    assert len(site.espn.asked) == 1
    site.switch()
    site.after(0)
    assert ages(site) == {"Before": 25, "In between": None}
    site.after(0.3, item("Before", 0, url=link(1)), item("In between", 0, url=link(2)), item("After", 0.1, url=link(3)))
    assert list(ages(site).items()) == [("After", 0.1), ("Before", 25.3), ("In between", None)]


# -- the earliest time counts ------------------------------------------------------------------------------------------
def test_a_time_that_jumps_forward_at_every_load_changes_nothing(world):
    site = world(10).switch()
    site.after(0, item("Old", 3, url=link(1)), item("Older", 4, url=link(2)))
    for n in range(1, 9):
        site.after(0.5, item("Older", 0, url=link(2)), item("Old", 0.01, url=link(1)))
        if n == 4:
            site.restart()
    assert list(ages(site).items()) == [("Old", 7), ("Older", 8)]


def test_an_earlier_time_counts(world):
    site = world(10).switch()
    site.after(0, item("One", 1, url=link(1)))
    site.after(0.5, item("One", 5, url=link(1)))
    assert ages(site) == {"One": 5}


def test_ten_new_ones_with_the_same_second_keep_the_feeds_order(world):
    site = world(10).switch()
    site.after(0, *ten(0.1))
    assert list(ages(site).items()) == [(name, 0.1) for name in NAMES]
    site.after(1, *reversed(ten(0)))
    assert set(ages(site).values()) == {1.1}


def test_the_same_headline_with_a_new_link_isnt_newer(world):
    site = world(10).switch()
    site.after(0, item("Same", 3, url=link(1)))
    site.after(1, item("Same", 0, url=link(2)), item("Other", 2, url=link(3)))
    assert list(ages(site).items()) == [("Other", 2), ("Same", 4)]
    site.restart()  # also saved for the new link
    site.after(1, item("Same", 0, url=link(2)))
    assert ages(site) == {"Same": 5}


def test_a_new_link_doesnt_give_an_age_to_a_headline_without_one(world):
    site = world().switch()
    site.after(0, item("Same", 3, url=link(1)))
    site.after(1, item("Same", 0, url=link(2)))
    assert ages(site) == {"Same": None}


def test_a_headline_that_comes_back_keeps_its_time(world):
    site = world(10).switch()
    site.after(0, *ten(1))
    site.after(0.5, item("New", 0.1, url=link("a")))
    site.restart()  # its text is gone now, its time isn't
    site.after(0.5, item("Alpha", 0, url=link(0)))
    assert ages(site) == {"Alpha": 2}


def test_times_of_a_regional_edition(world):
    site = world(10).switch()
    site.after(0, *(item(f"N{h}", h, url=link(h), zone="Asia/Kolkata") for h in (1, 2, 3, 30)))
    assert ages(site) == {"N1": 1, "N2": 2, "N3": 3, "N30": 30}
    site.after(0.5, *(item(f"N{h}", 0, url=link(h), zone="Asia/Kolkata") for h in (1, 2, 3, 30)))
    assert ages(site) == {"N1": 1.5, "N2": 2.5, "N3": 3.5, "N30": 30.5}


# -- 7 days, and "Trending now" ------------------------------------------------------------------------------------------
@pytest.mark.parametrize("loaded", [10, None])
def test_the_7_days_count_from_the_saved_time(world, loaded):
    site = world(loaded).switch()
    site.after(0, item("Stays in the feed", 0, url=link(1)))
    for _ in range(83):
        site.after(2, item("Stays in the feed", 0, url=link(1)))
    assert titles(site.get()) == ["Stays in the feed"]  # 166 hours
    site.after(1.9)
    assert titles(site.get()) == ["Stays in the feed"]
    site.after(0.3, item("Stays in the feed", 0, url=link(1)))
    assert titles(site.get()) == [] and len(site.saved("news_seen")["ESPN"]["seen"]) == 1  # still known, so it doesn't come back as a new one
    site.restart()
    site.after(0.3, item("Stays in the feed", 0, url=link(1)))
    assert titles(site.get()) == []


def test_an_id_is_forgotten_7_days_after_it_was_last_in_the_feed(world):
    site = world(10).switch()
    site.after(0, item("Goes", 1, url=link(1)), item("Stays", 1, url=link(2)))
    site.after(1, item("Stays", 1, url=link(2)))
    for days, left in ((3, 2), (3.9, 2), (0.2, 1)):
        site.after(days * 24)
        assert len(site.saved("news_seen")["ESPN"]["seen"]) == left
    site.switch(False)
    site.after(6.9 * 24)
    assert len(site.saved("news_seen")["ESPN"]["seen"]) == 1
    site.after(0.2 * 24)  # also while it is off
    assert site.saved("news_seen")["ESPN"]["seen"] == {}


def test_trending_needs_an_age(world):
    talk = [item("Barça and Bayern talk", 1, url=link(1)), item("Bayern and Real Madrid talk", 2, url=link(2)), item("Real Madrid and Barça talk", 3, url=link(3))]
    site = world().switch()
    site.after(0, *talk)
    assert site.get()["trending"] == [] and len(site.get()["items"]) == 3
    site.after(0.3, *talk, *(item(t, 0.1, url=link(t[:3])) for t in ("Again Barça and Bayern", "Once more Bayern and Real Madrid", "Yes, Real Madrid and Barça")))
    assert {(t["name"], t["headlines"]) for t in site.get()["trending"]} == {("Barça", 2), ("Bayern", 2), ("Real Madrid", 2)}


# -- saving --------------------------------------------------------------------------------------------------------------
def test_it_is_saved_only_if_something_changed_and_without_a_text(world):
    site = world(10).switch()
    site.after(0, *ten(1))
    assert len(site.writes) == 1
    site.after(0.26, *reversed(ten(0)))  # other times and another order: nothing new to save
    assert len(site.writes) == 1
    for path in ("", "/home", f"/clubs/{BARCA}"):
        site.get(path)
    site.after(0.26, *ten(0))
    assert len(site.writes) == 2  # only when the last good load was, every half an hour
    assert site.writes[0] == site.writes[1]
    site.after(0.26, *ten(0)[1:])
    assert len(site.writes) == 3 and [len(v) for v in site.saved("news_seen")["ESPN"]["seen"].values()].count(2) == 1
    text = json.dumps(site.saved("news_seen"))
    assert not any(word in text for word in (*NAMES, "http", "story")) and all(len(key) == 16 for key in site.saved("news_seen")["ESPN"]["seen"])
    for _ in range(5):
        site.look(60)
    assert len(site.writes) == 3


def test_if_it_cant_be_saved_the_news_goes_on_and_it_is_tried_again(world, monkeypatch, caplog):
    site = world(10).switch()
    write, down = news._write, [True]
    monkeypatch.setattr(news, "_write", lambda key, value: 1 / 0 if down else write(key, value))
    site.after(0, *ten(1))
    assert len(ages(site)) == 10 and "the times can't be saved" in caplog.text and site.saved("news_seen")["ESPN"]["seen"] == {}
    down.clear()
    site.look(60)
    assert len(site.saved("news_seen")["ESPN"]["seen"]) == 10 and len(site.espn.asked) == 1


def test_if_what_is_saved_cant_be_read_nothing_is_loaded(world, monkeypatch):
    """Otherwise every headline would look new, and the saved times would be lost."""
    site = world(10).switch()
    site.after(0, *ten(1))
    before = site.saved("news_seen")
    site.restart()
    read = news._read
    monkeypatch.setattr(news, "_read", lambda key: 1 / 0)
    with pytest.raises(ZeroDivisionError):
        asyncio.run(site.desk.load())
    assert len(site.espn.asked) == 1 and site.saved("news_seen") == before
    monkeypatch.setattr(news, "_read", read)
    site.after(0.5, *ten(0))
    assert set(ages(site).values()) == {1.5}


def test_the_admin_sees_them_in_the_same_order(world):
    site = world().switch()
    site.after(0, *ten(1))
    site.after(0.3, *ten(0), item("New", 0.1, url=link("a")))
    latest = site.as_("boss").get(ADMIN).json()["latest"]
    assert [i["title"] for i in latest] == ["New", *NAMES] and latest[0]["at"] and latest[1]["at"] is None
