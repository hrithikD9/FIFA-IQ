"""The live watcher: what it sends, to whom, and that nothing is sent twice or lost."""

import asyncio
from datetime import timedelta

import pytest

from app.services import jobs, live_watcher, match_alerts, match_watches, notifier
from app.services.live_watcher import LiveWatcher
from app.services.notifier import Notifier
from tests.fake_supabase import FakeSupabase
from tests.live_alerts_db import KICKOFF, Football, add_sql

FAN, FOLLOWER, PLAYER_FAN, ASKED, NOBODY = "fan", "follower", "player-fan", "asked", "nobody"
MATCH = "/results/501"


@pytest.fixture
def db(monkeypatch):
    """FAN likes Barça and doesn't follow it, FOLLOWER follows Real Madrid, PLAYER_FAN a player of Barça, ASKED chose "Notify me"."""
    fake = add_sql(FakeSupabase())
    for module in (match_alerts, match_watches, live_watcher, notifier):
        monkeypatch.setattr(module, "supabase", fake)
    fake.tables["users"] = [{"id": FAN, "favorites": {"club": {"id": 81}, "national_team": {"id": 760}}}, {"id": NOBODY, "favorites": {"club": {"id": 5}}}]
    fake.tables["follows"] = [
        {"id": 1, "user_id": FOLLOWER, "entity_type": "club", "entity_id": 86, "name": "Real Madrid CF", "crest": None},
        {"id": 2, "user_id": PLAYER_FAN, "entity_type": "player", "entity_id": 7, "name": "Raphinha", "crest": None, "meta": {"team_id": 81}},
    ]
    fake.tables["match_watches"] = [{"user_id": ASKED, "match_id": 501, "kickoff": KICKOFF.isoformat()}]
    return fake


class Evening:
    def __init__(self, db, football):
        self.db, self.football, self.watcher = db, football, LiveWatcher(football.svc)
        self.shown = None

    def restart(self):
        self.football.restart()
        self.watcher = LiveWatcher(self.football.svc)

    def look(self, minutes=1.0):
        """It is so much later. Returns the new notifications as "key" -> who has them."""
        before = len(self.db.tables.get("notifications", []))
        self.football.now += timedelta(minutes=minutes, seconds=1)
        self.shown = asyncio.run(self.watcher.look(self.football.now)) or self.shown
        new = {}
        for n in self.db.tables.get("notifications", [])[before:]:
            new.setdefault(n["dedupe_key"], []).append(n["user_id"])
        return {k: sorted(v) for k, v in new.items()}

    def looks(self, count=3):
        """So many, as one of them may be at the list, which doesn't say whether a goal was taken back."""
        sent = {}
        for _ in range(count):
            sent |= self.look()
        return sent

    def until(self, when, step=1.0):
        """Look every minute until then. Returns everything that was sent."""
        sent = {}
        while self.football.now < when:
            sent |= self.look(step)
        return sent

    def play(self, *score):
        """The match is on, with this score, and that is known."""
        self.football.now = KICKOFF - timedelta(minutes=2)
        self.look()
        self.football.now = KICKOFF
        self.football.is_now("IN_PLAY", 0, 0)
        self.look()
        self.football.is_now("IN_PLAY", *score)
        self.look()

    def bell(self, user):
        return [n["title"] for n in self.db.tables["notifications"] if n["user_id"] == user and n["dismissed_at"] is None]

    def state(self):
        return next(r["value"] for r in self.db.tables["notifier_state"] if r["key"] == live_watcher.STATE)


@pytest.fixture
def football(monkeypatch):
    fake = Football(monkeypatch)
    fake.game()
    return fake


@pytest.fixture
def evening(db, football):
    return Evening(db, football)


ALL = sorted([FAN, FOLLOWER, PLAYER_FAN, ASKED])


# -- a whole match -----------------------------------------------------------------------------------------------
def test_a_whole_match(db, evening, football):
    at = KICKOFF.isoformat().replace("+00:00", "Z")
    assert evening.until(KICKOFF - timedelta(minutes=59)) == {f"soon60:501:{at}": [ASKED, FAN]}
    assert evening.until(KICKOFF - timedelta(minutes=1)) == {f"soon15:501:{at}": [ASKED, FAN]}
    evening.until(KICKOFF)
    football.is_now("IN_PLAY", 0, 0)
    assert evening.look() == {"live:501": ALL}
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    goal = db.tables["notifications"][-1]
    assert (goal["kind"], goal["title"], goal["body"], goal["link"]) == ("goal", "GOAL! Barça 1–0 Real Madrid", "Barça scored · La Liga", MATCH)
    assert goal["image"] == "https://crests/81.png"
    assert goal["data"] == {
        "match_id": 501, "home": {"name": "Barça", "crest": "https://crests/81.png"}, "away": {"name": "Real Madrid", "crest": "https://crests/86.png"},
        "score": [1, 0], "scored": "home", "competition": "La Liga",
    }  # fmt: skip
    football.is_now("IN_PLAY", 1, 1)
    assert evening.look() == {"goal:501:1-1": ALL}
    assert (db.tables["notifications"][-1]["body"], db.tables["notifications"][-1]["image"]) == ("Real Madrid scored · La Liga", "https://crests/86.png")
    football.is_now("IN_PLAY", 2, 1)
    assert evening.look() == {"goal:501:2-1": ALL}
    football.is_now("IN_PLAY", 1, 1)  # taken back: that is certain after two answers
    assert evening.looks() == {}
    football.is_now("IN_PLAY", 2, 1)  # the same score again is another goal
    assert evening.looks() == {"goal:501:2-1:1": ALL}
    assert evening.look() == {}
    football.is_now("FINISHED")
    sent = evening.look() | evening.look()
    assert sent == {"result:501": ALL}
    assert evening.bell(FAN) == evening.bell(ASKED) == ["FT: Barça 2–1 Real Madrid"]
    assert db.tables["match_watches"] == []
    assert NOBODY not in {n["user_id"] for n in db.tables["notifications"]}
    assert evening.shown == ("ok", "No match is live. 4 goals sent in the last 24 hours.")


def test_the_same_goal_again_and_again(evening, football):
    """Each time it is taken back the next one has another key, also for a score that was never there before."""
    evening.play(2, 1)
    keys = []
    for score in [(1, 1), (2, 1), (1, 1), (2, 1), (2, 2)]:
        football.is_now("IN_PLAY", *score)
        keys += evening.looks()
    assert keys == ["goal:501:2-1:1", "goal:501:2-1:2", "goal:501:2-2:2"]


def test_the_same_goal_again_after_a_restart_in_between(evening, football):
    evening.play(2, 1)
    football.is_now("IN_PLAY", 1, 1)
    evening.look()
    evening.restart()
    evening.looks()
    football.is_now("IN_PLAY", 2, 1)
    assert list(evening.looks()) == ["goal:501:2-1:1"]


def test_a_goal_taken_back_while_the_server_was_away(evening, football):
    """Nobody is told anything old, but the next 2-1 is a new goal."""
    evening.play(2, 1)
    football.is_now("IN_PLAY", 1, 1)
    evening.restart()
    assert evening.look(20) == evening.looks() == {}
    football.is_now("IN_PLAY", 2, 1)
    assert list(evening.looks()) == ["goal:501:2-1:1"]


def test_one_goal_taken_back_and_one_scored_between_two_looks(db, evening, football):
    evening.play(1, 0)
    football.is_now("IN_PLAY", 0, 1)
    assert list(evening.look()) == ["goal:501:0-1:1"]
    assert db.tables["notifications"][-1]["body"] == "Real Madrid scored · La Liga"


def test_several_goals_between_two_looks_are_one(db, evening, football):
    evening.play(0, 0)
    football.is_now("IN_PLAY", 2, 0)
    assert list(evening.look()) == ["goal:501:2-0"]
    assert db.tables["notifications"][-1]["body"] == "Barça scored · La Liga"
    football.is_now("IN_PLAY", 3, 2)
    assert list(evening.look()) == ["goal:501:3-2"]
    last = {n["user_id"]: n for n in db.tables["notifications"]}
    assert last[FAN]["body"] == "Both teams scored · La Liga"
    assert (last[FAN]["image"], last[FOLLOWER]["image"], last[ASKED]["image"]) == ("https://crests/81.png", "https://crests/86.png", None)


# -- nothing twice, nothing lost, nothing old ---------------------------------------------------------------------
def test_a_restart_in_the_middle_neither_repeats_nor_loses_a_goal(evening, football):
    evening.play(1, 0)
    evening.restart()
    assert evening.look() == {}
    football.is_now("IN_PLAY", 2, 0)
    evening.restart()
    assert list(evening.look(5)) == ["goal:501:2-0"]


def test_after_a_long_gap_it_only_takes_over_the_scores(evening, football):
    evening.play(1, 0)
    football.is_now("IN_PLAY", 3, 0)
    evening.restart()
    assert evening.look(16) == {}
    football.is_now("IN_PLAY", 3, 1)
    assert list(evening.look()) == ["goal:501:3-1"]


def test_a_match_that_is_over_after_a_long_gap_is_left_to_the_notifier(evening, football):
    evening.play(1, 0)
    football.is_now("FINISHED")
    evening.restart()
    assert evening.look(40) == evening.look() == {}


def test_a_match_first_seen_with_goals_is_taken_over_silently(evening, football):
    football.now = KICKOFF - timedelta(minutes=2)
    evening.look()
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look(4) == {}
    football.is_now("IN_PLAY", 1, 1)
    assert list(evening.look()) == ["goal:501:1-1"]


def test_the_very_first_look_is_silent(evening, football):
    football.now = KICKOFF + timedelta(minutes=30)
    football.is_now("IN_PLAY", 0, 0)
    assert evening.look() == {}
    football.is_now("IN_PLAY", 1, 0)
    assert list(evening.look()) == ["goal:501:1-0"]


def test_no_score_yet_counts_as_nil_nil_and_a_score_that_goes_away_changes_nothing(evening, football):
    evening.until(KICKOFF)
    football.is_now("IN_PLAY", None, None)
    assert list(evening.look()) == ["live:501"]
    football.is_now("IN_PLAY", 1, 0)
    assert list(evening.look()) == ["goal:501:1-0"]
    football.is_now("IN_PLAY", None, None)
    assert evening.look() == {}
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {}


def test_two_servers_at_once(db, evening, football):
    """During a deployment. The second one read the state before the first one saved it."""
    evening.play(0, 0)
    other = LiveWatcher(football.svc)
    football.is_now("IN_PLAY", 1, 0)
    football.now += timedelta(minutes=1, seconds=1)
    real, read = live_watcher._load, live_watcher._load()

    async def both():
        live_watcher._load = lambda: (dict(read[0]), read[1])
        try:
            await asyncio.gather(evening.watcher.look(football.now), other.look(football.now + timedelta(seconds=1)))
        finally:
            live_watcher._load = real

    asyncio.run(both())
    assert [n["user_id"] for n in db.tables["notifications"] if n["kind"] == "goal"].count(FAN) == 1
    football.is_now("IN_PLAY", 2, 0)
    assert list(evening.look()) == ["goal:501:2-0"]


def test_a_server_that_was_overtaken_does_not_save(db, evening, football):
    evening.play(1, 0)
    old, _ = live_watcher._load()
    football.is_now("IN_PLAY", 2, 0)
    evening.look()
    live_watcher._save(old, old["value"], football.now)
    assert evening.state()["matches"]["501"]["score"] == [2, 0]


def test_if_the_database_fails_the_goal_is_sent_a_minute_later(db, evening, football, monkeypatch):
    evening.play(0, 0)
    football.is_now("IN_PLAY", 1, 0)
    send = db.functions["match_alerts_send"]

    def fails(tables, params):
        raise RuntimeError("connection lost")

    db.functions["match_alerts_send"] = fails
    with pytest.raises(RuntimeError):
        evening.look()
    db.functions["match_alerts_send"] = send
    assert list(evening.look()) == ["goal:501:1-0"]


def test_if_only_saving_fails_nobody_gets_it_twice(evening, football, monkeypatch):
    evening.play(0, 0)
    football.is_now("IN_PLAY", 1, 0)
    save = live_watcher._save

    def fails(*_):
        raise RuntimeError("connection lost")

    monkeypatch.setattr(live_watcher, "_save", fails)
    with pytest.raises(RuntimeError):
        evening.look()
    monkeypatch.setattr(live_watcher, "_save", save)
    assert evening.look() == {}
    football.is_now("IN_PLAY", 2, 0)
    assert list(evening.look()) == ["goal:501:2-0"]


# -- the football data ---------------------------------------------------------------------------------------------
@pytest.mark.parametrize("status", [429, 500, 403])
def test_an_error_changes_nothing_and_the_goal_comes_later(evening, football, status):
    evening.play(1, 0)
    football.down = status
    assert evening.look() == evening.look() == {}
    assert evening.shown == ("degraded", "1 match is live. 1 goal sent in the last 24 hours. The football data didn't answer, trying again in a minute.")
    football.down, _ = False, football.is_now("IN_PLAY", 2, 0)
    assert list(evening.look()) == ["goal:501:2-0"]
    assert evening.shown[0] == "ok"


def test_our_own_limit_is_treated_the_same(evening, football):
    evening.play(1, 0)
    football.is_now("IN_PLAY", 2, 0)
    football.limiter.limit, football.limiter.max_wait = 0, 0
    football.limiter._calls.append(10**9)
    assert evening.look() == {}
    football.limiter.limit = 1000
    football.limiter._calls.clear()
    assert list(evening.look()) == ["goal:501:2-0"]


def test_no_answer_at_all_after_a_restart(evening, football):
    football.down = 500
    assert evening.look() == {}
    assert evening.shown[0] == "degraded"
    football.down = False
    evening.until(football.now + timedelta(minutes=3))
    assert evening.shown == ("ok", "No match is live. 0 goals sent in the last 24 hours.")


def test_an_older_copy_is_ignored(evening, football):
    evening.play(1, 0)
    state = evening.state()
    old = football.now - timedelta(minutes=3)
    live = asyncio.run(football.svc.live())["matches"]
    live[0]["score"]["home"] = 0
    after, told, over = live_watcher.take(state, live, old, football.now)
    assert (after["matches"]["501"], told, over) == (state["matches"]["501"], [], [])


def test_extra_time_and_penalties(evening, football):
    """Not in the live feed: the list says how it goes on. Kicks from the penalty spot aren't goals."""
    evening.play(1, 1)
    football.now += timedelta(minutes=100)
    evening.look(0.5)
    football.is_now("PAUSED", 1, 1)
    evening.look()
    football.is_now("EXTRA_TIME", 1, 1)
    assert evening.look() == evening.look() == {}
    football.is_now("EXTRA_TIME", 2, 1, duration="EXTRA_TIME")
    assert list(evening.look()) == ["goal:501:2-1"]
    football.is_now("EXTRA_TIME", 2, 2)
    assert list(evening.look()) == ["goal:501:2-2"]
    football.is_now("PENALTY_SHOOTOUT", 5, 4, duration="PENALTY_SHOOTOUT")
    assert evening.look() == {}
    football.is_now("FINISHED", 7, 6, duration="PENALTY_SHOOTOUT", regularTime={"home": 1, "away": 1}, extraTime={"home": 1, "away": 1}, penalties={"home": 5, "away": 4})
    assert list(evening.look()) == ["result:501"]
    assert evening.bell(FAN) == ["FT: Barça 2–2 Real Madrid (5–4 pens)"]


def test_a_match_that_disappears(evening, football):
    """From the feed and the list: it is no result. If it comes back soon, it goes on; later, only the score is taken over."""
    evening.play(1, 0)
    football.games[501]["gone"] = True
    assert evening.until(football.now + timedelta(minutes=10)) == {}
    del football.games[501]["gone"]
    football.is_now("IN_PLAY", 2, 0)
    assert list(evening.until(football.now + timedelta(minutes=2))) == ["goal:501:2-0"]
    football.games[501]["gone"] = True
    evening.until(football.now + timedelta(minutes=20))
    del football.games[501]["gone"]
    football.is_now("IN_PLAY", 3, 0)
    assert evening.until(football.now + timedelta(minutes=2)) == {}


def test_a_match_that_never_comes_back_is_given_up(evening, football):
    evening.play(1, 0)
    football.games[501]["gone"] = True
    evening.until(KICKOFF + timedelta(hours=4, minutes=2))
    football.asked.clear()
    evening.until(football.now + timedelta(minutes=30))
    assert len(football.asked) <= 7  # only the list every five minutes
    evening.until(KICKOFF + timedelta(hours=37), step=5)
    assert evening.state()["matches"] == {}


def test_a_suspended_match_is_no_result(evening, football):
    evening.play(1, 0)
    football.is_now("SUSPENDED")
    assert evening.until(football.now + timedelta(minutes=5)) == {}
    football.is_now("IN_PLAY", 2, 0)
    assert list(evening.until(football.now + timedelta(minutes=6))) == ["goal:501:2-0"]


def test_a_match_past_midnight(db, evening, football):
    kickoff = KICKOFF + timedelta(hours=3, minutes=15)  # 23:15
    football.game(501, kickoff=kickoff)
    late = evening.until(kickoff)
    assert [k.split(":")[0] for k in late] == ["soon60", "soon15"]
    football.is_now("IN_PLAY", 0, 0)
    assert list(evening.look()) == ["live:501"]
    evening.until(kickoff + timedelta(minutes=50))  # 00:05
    football.is_now("IN_PLAY", 0, 1)
    assert list(evening.look()) == ["goal:501:0-1"]
    football.is_now("FINISHED")
    assert list(evening.look() | evening.look()) == ["result:501"]


def test_a_match_just_after_midnight_is_counted_down_the_day_before(evening, football):
    football.game(501, kickoff=KICKOFF + timedelta(hours=4, minutes=30))  # 00:30
    assert [k.split(":")[0] for k in evening.until(KICKOFF + timedelta(hours=4, minutes=20))] == ["soon60", "soon15"]


# -- countdowns ----------------------------------------------------------------------------------------------------
def test_a_countdown(db, evening, football):
    evening.until(KICKOFF - timedelta(minutes=58))
    row = db.tables["notifications"][0]
    assert (row["kind"], row["title"], row["body"]) == ("countdown", "1 hour to kick-off: Barça vs Real Madrid", "La Liga")
    assert row["data"] == {"kickoff": "2026-12-28T20:00:00Z"}
    assert {n["user_id"]: n["image"] for n in db.tables["notifications"]} == {FAN: "https://crests/81.png", ASKED: None}


@pytest.mark.parametrize(("ago", "sent"), [(4.9, True), (5.1, False)])
@pytest.mark.parametrize("before", [60, 15])
def test_a_countdown_is_never_more_than_five_minutes_late(evening, football, before, ago, sent):
    football.now = KICKOFF - timedelta(minutes=before) + timedelta(minutes=ago - 1, seconds=-1)
    assert bool(evening.look()) == sent


def test_not_while_only_the_day_is_known_and_not_if_it_is_off(evening, football):
    football.is_now("SCHEDULED")
    assert evening.until(KICKOFF - timedelta(minutes=50)) == {}
    football.is_now("POSTPONED")
    assert evening.until(KICKOFF + timedelta(minutes=10)) == {}


def test_a_moved_kick_off_is_counted_down_again(evening, football):
    evening.until(KICKOFF - timedelta(minutes=55))
    football.game(501, kickoff=KICKOFF + timedelta(minutes=45))
    assert list(evening.until(KICKOFF + timedelta(minutes=40))) == ["soon60:501:2026-12-28T20:45:00Z", "soon15:501:2026-12-28T20:45:00Z"]


def test_countdowns_come_while_the_football_data_does_not_answer(evening, football):
    evening.until(KICKOFF - timedelta(minutes=30))
    football.down = 500
    assert [k.split(":")[0] for k in evening.until(KICKOFF - timedelta(minutes=5))] == ["soon15"]


def test_countdowns_of_a_national_team_are_only_for_who_asked(db, evening, football):
    football.game(601, home=(760, "Spain", "Spain"), away=(762, "Argentina", "Argentina"), code="WC")
    db.tables["match_watches"].append({"user_id": ASKED, "match_id": 601, "kickoff": KICKOFF.isoformat()})
    sent = evening.until(KICKOFF)
    assert {tuple(v) for k, v in sent.items() if ":601:" in k} == {(ASKED,)}
    football.is_now("IN_PLAY", 0, 0, match_id=601)
    assert evening.look() == {"live:601": [ASKED, FAN]}  # her national team, and not only her club


# -- settings and the switch --------------------------------------------------------------------------------------
def test_each_person_can_switch_goals_and_countdowns_off(db, evening, football):
    everything_off = {k: False for k in ("goal", "countdown", "match_reminder", "result")}
    db.tables["notification_prefs"] = [
        {"user_id": FAN, "prefs": {"goal": False, "countdown": False}}, {"user_id": FOLLOWER, "prefs": {"result": False}}, {"user_id": ASKED, "prefs": everything_off}
    ]  # fmt: skip
    assert evening.until(KICKOFF) == {}
    football.is_now("IN_PLAY", 0, 0)
    assert evening.look() == {"live:501": ALL}  # ASKED asked for it
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": [FOLLOWER, PLAYER_FAN]}  # goals no longer depend on "Results"
    football.is_now("FINISHED")
    assert evening.look() | evening.look() == {"result:501": sorted([ASKED, FAN, PLAYER_FAN])}


def switch(db, on):
    db.table("notifier_state").upsert({"key": match_alerts.SWITCH, "value": on}, on_conflict="key").execute()


def test_switched_off_for_everyone(db, evening, football):
    evening.play(1, 0)
    switch(db, False)
    football.is_now("IN_PLAY", 2, 0)
    football.asked.clear()
    assert evening.look() == evening.look() == evening.look() == {}
    assert football.asked == []  # it doesn't even look
    football.is_now("IN_PLAY", 3, 0)
    switch(db, True)
    assert evening.look() == {}  # what happened meanwhile isn't told later
    football.is_now("IN_PLAY", 4, 0)
    assert list(evening.look()) == ["goal:501:4-0"]


def test_switched_off_before_a_countdown(db, evening, football):
    switch(db, False)
    assert evening.until(KICKOFF) == {}


# -- requests, and the job ----------------------------------------------------------------------------------------
def test_at_most_one_request_a_look_and_few_without_a_match(evening, football):
    for i in range(2, 12):
        football.game(500 + i, home=(100 + i, "A", "A"), away=(200 + i, "B", "B"))
    evening.until(KICKOFF - timedelta(minutes=6))
    assert set(football.asked) == {"list"} and len(football.asked) <= 24  # nearly two hours
    evening.until(KICKOFF)
    for i in football.games:
        football.is_now("IN_PLAY", 0, 0, match_id=i)
    for minute in range(60):
        before = len(football.asked)
        if minute == 30:
            football.is_now("EXTRA_TIME", 0, 0)  # leaves the feed
        evening.look()
        assert len(football.asked) - before <= 1


def test_it_uses_the_copy_that_the_site_has_just_asked_for(evening, football):
    evening.play(0, 0)
    football.now += timedelta(seconds=61)
    asyncio.run(football.svc.live())  # a page
    football.asked.clear()
    evening.look(0.1)
    assert football.asked == []


def test_no_database_request_while_it_rests(db, evening, football, monkeypatch):
    football.games.clear()
    evening.look()
    monkeypatch.setattr(live_watcher, "_load", lambda: pytest.fail("asked the database"))
    for _ in range(4):
        evening.look(1)


def test_nothing_blocks_the_server(db, evening, football):
    evening.play(1, 0)
    football.is_now("FINISHED")
    evening.look()
    evening.look()
    assert db.loop_calls == 0


def test_without_the_sql_it_says_so_and_asks_nobody(football, job_status_db, monkeypatch):
    waits = []

    async def sleep(seconds):
        waits.append(seconds)
        if len(waits) == 3:
            raise asyncio.CancelledError

    monkeypatch.setattr(live_watcher.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(live_watcher.live_watcher_loop(football.svc))
    run = jobs.latest()["live_watcher"]
    assert (run["state"], run["detail"]) == ("failed", "Not set up: run backend/supabase_live_alerts.sql in Supabase.")
    assert football.asked == [] and [round(w) for w in waits] == [20, 60, 60]


def test_a_crash_does_not_stop_it(db, football, monkeypatch):
    looks = []

    async def look(self, now=None):
        looks.append(1)
        raise KeyError("x")

    async def sleep(seconds):
        if len(looks) == 2:
            raise asyncio.CancelledError

    monkeypatch.setattr(LiveWatcher, "look", look)
    monkeypatch.setattr(live_watcher.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(live_watcher.live_watcher_loop(football.svc))
    assert jobs.latest()["live_watcher"]["detail"] == "The last look failed (KeyError), trying again in a minute."


def test_not_in_demo_mode_and_not_without_the_notifier(monkeypatch):
    monkeypatch.setenv("NOTIFIER", "1")
    assert live_watcher.watcher_enabled()
    monkeypatch.setenv("DEMO_MODE", "1")
    assert not live_watcher.watcher_enabled()
    monkeypatch.delenv("DEMO_MODE")
    monkeypatch.setenv("NOTIFIER", "0")
    assert not live_watcher.watcher_enabled()


# -- together with the notifier -----------------------------------------------------------------------------------
@pytest.fixture
def run_notifier(monkeypatch, football):
    async def nothing(*_):
        return None

    monkeypatch.setattr(notifier.league, "club_elo_due", lambda now: False)
    monkeypatch.setattr(notifier.league, "supabase", FakeSupabase())
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: ""))
    monkeypatch.setattr(Notifier, "_refresh_model_data", staticmethod(lambda text: []))
    for name in ("standings", "scorers"):
        monkeypatch.setattr(type(football.svc), name, lambda self, *a: _no_tables())

    def run():
        return asyncio.run(Notifier(football.svc, spacing_seconds=0).run_once(football.now))

    return run


async def _no_tables():
    return {"tables": [], "scorers": [], "meta": {"fetched_at": "2026-12-01T00:00:00+00:00"}}


def test_the_notifier_sends_nothing_a_second_time(db, evening, football, run_notifier):
    evening.play(1, 0)
    count = len(db.tables["notifications"])
    run_notifier()
    assert len(db.tables["notifications"]) == count
    football.is_now("FINISHED")
    evening.look()
    evening.look()
    count = len(db.tables["notifications"])
    run_notifier()
    assert len(db.tables["notifications"]) == count
    assert evening.bell(FAN) == ["FT: Barça 1–0 Real Madrid"]


def test_the_notifier_alone_reaches_the_same_people_and_tidies_the_bell(db, evening, football, run_notifier):
    """After a sleep, or while goals and countdowns are switched off."""
    football.now = KICKOFF + timedelta(minutes=5)
    football.is_now("IN_PLAY", 0, 0)
    assert run_notifier()["rows"] == 4
    assert sorted(n["user_id"] for n in db.tables["notifications"] if n["dedupe_key"] == "live:501") == ALL
    db.table("notifications").insert({"user_id": FAN, "kind": "goal", "title": "GOAL!", "link": MATCH, "dedupe_key": "goal:501:1-0"}).execute()
    football.is_now("FINISHED", 1, 0)
    football.now += timedelta(hours=2)
    run_notifier()
    assert evening.bell(FAN) == evening.bell(ASKED) == ["FT: Barça 1–0 Real Madrid"]
    assert db.tables["match_watches"] == []


def test_without_the_sql_the_notifier_works_as_before(db, football, run_notifier):
    for name in ("match_alerts_send", "match_alerts_over", "match_watches_follow"):
        del db.functions[name]
    football.now = KICKOFF + timedelta(minutes=5)
    football.is_now("IN_PLAY", 0, 0)
    run_notifier()
    assert [(n["user_id"], n["dedupe_key"]) for n in db.tables["notifications"]] == [(FOLLOWER, "live:501")]


def test_the_notifier_follows_a_moved_kick_off(db, football, run_notifier):
    football.game(501, kickoff=KICKOFF + timedelta(hours=1))
    run_notifier()
    assert db.tables["match_watches"][0]["kickoff"] == "2026-12-28T21:00:00Z"
