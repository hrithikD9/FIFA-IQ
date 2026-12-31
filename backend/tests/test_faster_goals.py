"""Goals and kick-offs from whoever knows first, one score per match, and the site that shows at least what was told."""

import asyncio
import copy
import json
import statistics
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.routers import football as routes
from app.services import live_events, live_watcher, match_alerts, told_scores
from app.services.live_events import reading
from app.services.live_watcher import LiveWatcher
from tests.live_alerts_db import KICKOFF
from tests.live_evening import Game, Goal, Night, fans, new_years_eve, saturday
from tests.test_live_events import ALL, AWAY, HOME, api, db, event, evening, football, goal, red  # noqa: F401

minutes = lambda n: timedelta(minutes=n)  # noqa: E731


def night(db, monkeypatch, *goals, **how):
    """One match, Barça vs Real Madrid."""
    game = Game(501, (81, "Barça"), (86, "Real Madrid"), KICKOFF, list(goals), "PD")
    fans(db, [game])
    return Night(db, monkeypatch, [game], **how), game


def lines(db):
    return [(n["title"], n["body"]) for n in db.tables["notifications"] if n["kind"] == "goal"]


# -- evenings, minute by minute ------------------------------------------------------------------------------------------
@pytest.mark.parametrize("list_behind", [7, 9, 12])
def test_new_years_eve(db, monkeypatch, list_behind):  # noqa: F811
    """football-data.org is 7 minutes late, its list still later, and API-Football is asked every 2 minutes."""
    games = new_years_eve()
    fans(db, games)
    n = Night(db, monkeypatch, games, behind=7, list_behind=list_behind).go()
    late = n.lateness()
    assert len(late) == len(n.goals()) == len(set(n.goals())) == 13 and None not in late
    assert statistics.mean(late) < 2.5 and max(late) < 4
    assert max(n.kickoffs()) < 4 and len(n.kickoffs()) == 4
    assert len([k for _, k in n.sent if k.startswith("result:")]) == 4
    assert len(n.api.asked) <= 82  # as many as before this was built
    assert all(b - a >= minutes(2) for a, b in zip(n.api.asked, n.api.asked[1:]))  # none only for a name
    said = lines(db)
    assert said.count(("GOAL! Aston Villa 2–3 Liverpool", "Federico Chiesa 71’ · Premier League")) == 1
    assert ("GOAL! Aston Villa 1–2 Liverpool", "Gakpo 38’ (pen) · Premier League") in said and not any("scored" in body for _, body in said)


def test_a_saturday_of_eleven_hours(db, monkeypatch):  # noqa: F811
    games = saturday()
    assert max(g.end for g in games) - min(g.kickoff for g in games) >= timedelta(hours=11)  # from the first kick-off to the last whistle
    fans(db, games)
    n = Night(db, monkeypatch, games, behind=7, list_behind=9).go()
    late = n.lateness()
    assert None not in late and len(n.goals()) == len(late) == 57 and all(k.count(":") == 1 for k in n.goals())
    assert statistics.mean(late) < 5 and len(n.api.asked) <= 90
    assert n.admin()["left"] >= 10
    assert max(b - a for a, b in zip(n.api.asked, n.api.asked[1:])) <= minutes(17)


def test_without_api_football_all_is_as_late_as_before_and_nothing_is_lost(db, monkeypatch):  # noqa: F811
    games = new_years_eve()
    fans(db, games)
    n = Night(db, monkeypatch, games, behind=7, list_behind=9)
    n.api.status = 500
    n.go()
    assert len(n.goals()) == 13 and None not in n.lateness() and 7 <= min(n.lateness()) and max(n.lateness()) < 9.5


def test_no_requests_left(db, monkeypatch):  # noqa: F811
    n, game = night(db, monkeypatch, Goal(20, "home", "Raphinha"), Goal(70, "away", "Rodrygo"))
    n.go(KICKOFF + minutes(40))
    n.watcher.events.state["left"] = 10
    n.api.spent[KICKOFF.date()] = 90
    n.go()
    assert n.goals() == ["501:1-0", "501:1-1"] and n.admin()["left"] == 10
    first, second = n.lateness()
    assert first < 4 and 6 < second < 8.5
    assert lines(db)[1][1] == "Real Madrid scored · La Liga"


def test_a_match_that_is_not_found(db, monkeypatch):  # noqa: F811
    n, game = night(db, monkeypatch, Goal(20, "home", "Raphinha"))
    n.api.unknown = {501}
    n.go()
    assert n.goals() == ["501:1-0"] and n.lateness()[0] > 6 and n.kickoffs()[0] > 6
    assert lines(db) == [("GOAL! Barça 1–0 Real Madrid", "Barça scored · La Liga")]


def test_no_more_requests_than_before_for_one_match(db, monkeypatch):  # noqa: F811
    """The code from before asked 49 times in this one: from football-data.org's kick-off to its end, and at each goal for the name."""
    n, game = night(db, monkeypatch, Goal(20, "home", "Raphinha"), Goal(55, "away", "Rodrygo"), Goal(80, "home", "Raphinha"))
    n.go()
    assert len(n.api.asked) <= 49
    assert KICKOFF + minutes(2) <= n.api.asked[0] <= KICKOFF + minutes(4) and n.api.asked[-1] <= game.end + minutes(4)
    rest = max(b - a for a, b in zip(n.api.asked, n.api.asked[1:]))
    assert minutes(14) < rest < minutes(20)


def test_both_teams_and_the_same_player_between_two_answers(db, monkeypatch):  # noqa: F811
    n, _ = night(db, monkeypatch, Goal(20, "home", "Raphinha"), Goal(21, "away", "Rodrygo"), Goal(60, "home", "Raphinha"), Goal(61, "home", "Raphinha"))
    monkeypatch.setattr(live_events, "LEAST", minutes(5))
    n.go()
    assert n.goals() == ["501:1-0", "501:1-1", "501:2-1", "501:3-1"]
    assert [body.split(" ·")[0] for _, body in lines(db)] == ["Raphinha 20’", "Rodrygo 21’", "Raphinha 60’", "Raphinha 61’"]


def test_an_own_goal_and_a_penalty(db, monkeypatch):  # noqa: F811
    n, _ = night(db, monkeypatch, Goal(20, "home", "Tchouaméni", "Own Goal"), Goal(50, "away", "Rodrygo", "Penalty"))
    n.go()
    assert lines(db) == [("GOAL! Barça 1–0 Real Madrid", "Own goal: Tchouaméni 20’ · La Liga"), ("GOAL! Barça 1–1 Real Madrid", "Rodrygo 50’ (pen) · La Liga")]


@pytest.mark.parametrize("every", [1, 3, 7])
def test_restarts_all_the_time(db, monkeypatch, every):  # noqa: F811
    n, _ = night(db, monkeypatch, Goal(20, "home", "Raphinha", var=3), Goal(30, "home", "Raphinha"), Goal(70, "away", "Rodrygo"), list_behind=9)
    looks = []

    def restart(n):
        looks.append(1)
        if len(looks) % every == 0:
            n.restart()

    n.go(each=restart)
    assert n.goals()[-1].startswith("501:1-1") and None not in n.lateness()
    assert [b.split(" ·")[0] for _, b in lines(db)] == ["Raphinha 20’", "Raphinha 30’", "Rodrygo 70’"]


def test_two_servers_all_evening(db, monkeypatch):  # noqa: F811
    n, _ = night(db, monkeypatch, Goal(20, "home", "Raphinha", var=3), Goal(30, "home", "Raphinha"), Goal(70, "away", "Rodrygo"), list_behind=9)
    other = LiveWatcher(n.football.svc)

    async def both():
        for look in (LiveWatcher.look, LiveWatcher.look_at_events):
            await asyncio.gather(look(n.watcher, n.football.now), look(other, n.football.now + timedelta(milliseconds=5)))

    while n.football.now < KICKOFF + minutes(125):
        n.football.now += timedelta(seconds=61)
        asyncio.run(both())
    assert [b.split(" ·")[0] for _, b in lines(db)] == ["Raphinha 20’", "Raphinha 30’", "Rodrygo 70’"]


# -- the double goal --------------------------------------------------------------------------------------------------------
def older_list(football, *score):  # noqa: F811
    """The list has this score, whatever the feed has."""
    real = football._answer

    def answer(request):
        said = real(request)
        if "status" in request.url.params or not request.url.path.endswith("/matches"):
            return said
        body = json.loads(said.content)
        for m in body["matches"]:
            m["score"]["fullTime"] = dict(zip(("home", "away"), score))
        return httpx.Response(200, json=body)

    football.svc.fd._transport, football.svc.fd._client = httpx.MockTransport(answer), None


def test_an_older_list_is_not_a_goal_taken_back(evening, football, db):  # noqa: F811
    """31 December: "GOAL! Aston Villa 2–3 Liverpool" at 03:56:55 and 03:58:57. The list, looked at in the minute between, still had 2–2."""
    evening.play(2, 2, minute=70)
    older_list(football, 2, 2)
    football.is_now("IN_PLAY", 2, 3)
    sent, before = [], len(football.asked)
    for _ in range(12):
        sent += evening.look()
    assert football.asked[before:].count("list") >= 2
    assert sent == ["goal:501:2-3"]
    assert evening_state(db)["back"] == 0


def test_a_list_that_is_ahead_of_the_feed(evening, football):  # noqa: F811
    evening.play(0, 0)
    older_list(football, 1, 0)
    sent = []
    for _ in range(8):
        sent += evening.look()
    football.is_now("IN_PLAY", 1, 0)
    for _ in range(8):
        sent += evening.look()
    assert sent == ["goal:501:1-0"]


def test_a_list_that_loses_a_goal_again(evening, football, db):  # noqa: F811
    """It had the goal, and then two older answers. The feed has it all the time."""
    evening.play(1, 0)
    for _ in range(6):
        evening.look()
    assert evening_state(db)["shown"]["list"] == [1, 0]
    older_list(football, 0, 0)
    before = len(football.asked)
    assert all(evening.look() == {} for _ in range(14))
    assert football.asked[before:].count("list") >= 2 and evening_state(db)["back"] == 0


def test_the_first_look_after_a_long_sleep_is_at_a_list_that_is_ahead(evening, football):  # noqa: F811
    """It takes over the goal without telling. The feed, which is behind, doesn't make it a goal taken back and a new one."""
    football.now = KICKOFF + minutes(30)
    older_list(football, 1, 0)
    football.is_now("IN_PLAY", 0, 0)
    assert all(evening.look() == {} for _ in range(4))
    football.is_now("IN_PLAY", 1, 0)
    assert all(evening.look() == {} for _ in range(6))


def test_an_older_list_after_a_goal_was_taken_back(evening, football):  # noqa: F811
    evening.play(1, 0)
    older_list(football, 1, 0)
    football.is_now("IN_PLAY", 0, 0)
    assert all(evening.look() == {} for _ in range(12))
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() | evening.look() == {"goal:501:1-0:1": ALL}


def evening_state(db):  # noqa: F811
    return next(r["value"] for r in db.tables["notifier_state"] if r["key"] == live_watcher.STATE)["matches"]["501"]


def test_one_answer_without_the_goal_says_nothing(evening, football, db):  # noqa: F811
    evening.play(1, 0)
    evening.look(), evening.look()
    football.is_now("IN_PLAY", 0, 0)
    before = len(football.asked)
    evening.look()
    if football.asked[before:] == ["list"]:
        evening.look()
    assert evening_state(db)["score"] == [1, 0]
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() | evening.look() == {}


MATCH = {
    "id": 501, "utc_date": KICKOFF.isoformat(), "status": "live", "status_raw": "IN_PLAY", "is_international": False, "competition": {"code": "PD", "name": "La Liga"},
    "home_team": {"id": 81, "name": "Barça"}, "away_team": {"id": 86, "name": "Real Madrid"}, "score": {"home": 0, "away": 0, "duration": "REGULAR"},
}  # fmt: skip


def feed_says(score, at, state):
    return live_watcher.take(state, [{**MATCH, "score": {"home": score[0], "away": score[1], "duration": "REGULAR"}}], at, at)


@pytest.mark.parametrize(("seconds", "back"), [(59, 0), (60, 1)])
def test_two_answers_are_a_minute_apart(seconds, back):
    at, state = KICKOFF, {"at": (KICKOFF - minutes(1)).isoformat(), "matches": {}, "goals": []}
    state = feed_says([0, 0], at, state)[0]
    state = feed_says([1, 0], at + minutes(1), state)[0]
    state = feed_says([0, 0], at + minutes(2), state)[0]
    state = feed_says([0, 0], at + minutes(2) + timedelta(seconds=seconds), state)[0]
    assert (state["matches"]["501"]["back"], state["matches"]["501"]["score"]) == (back, [1 - back, 0])


def test_the_same_player_and_minute_after_the_feed_had_lost_the_goal(evening, football, api):  # noqa: F811
    """Taken back for the feed, and then there again. Then a real one."""
    evening.play(0, 0)
    api.happens(goal("Raphinha", 31))
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    football.is_now("IN_PLAY", 0, 0)
    for _ in range(4):
        assert evening.look() == {}
    assert evening_state(evening.db)["back"] == 1
    football.is_now("IN_PLAY", 1, 0)
    for _ in range(4):
        assert evening.look() == {}
    api.happens(goal("Raphinha", 40))
    football.is_now("IN_PLAY", 2, 0)
    assert evening.look() | evening.look() == {"goal:501:2-0:1": ALL}


# -- VAR ----------------------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("shown", [True, False])
def test_var_after_it_was_told(db, monkeypatch, shown):  # noqa: F811
    """football-data.org shows the goal late, when it doesn't count any more, or never. The next one is a goal."""
    n, _ = night(db, monkeypatch, Goal(20, "home", "Raphinha", var=4, shown=shown), Goal(29, "home", "Lamine Yamal"), list_behind=9)
    n.go()
    assert n.goals() == ["501:1-0", "501:1-0:1"]
    assert [b.split(" ·")[0] for _, b in lines(db)] == ["Raphinha 20’", "Lamine Yamal 29’"] and n.lateness()[0] < 4


class Known:
    """What is known about one match, and answers of API-Football a few minutes apart."""

    def __init__(self):
        self.state, self.now = {"at": KICKOFF.isoformat(), "matches": {}, "goals": []}, KICKOFF
        self.state = feed_says([0, 0], KICKOFF, self.state)[0]

    def hears(self, score, *events, minute):
        self.now = KICKOFF + minutes(minute)
        item = {
            "fixture": {"id": 1, "periods": {"first": int(KICKOFF.timestamp())}, "status": {"short": "1H", "elapsed": minute}}, "events": list(events),
            "goals": dict(zip(("home", "away"), score)), "teams": {"home": {"id": HOME}, "away": {"id": AWAY}},
        }  # fmt: skip
        said = reading(item, {"fixture": 1, "home": HOME, "away": AWAY}, self.now)
        self.state, told = live_watcher.take_events(self.state, [(MATCH, said)] if said else [], self.now)
        return [(t["key"], t["body"].split(" ·")[0]) for t in told]

    @property
    def score(self):
        return self.state["matches"]["501"]["score"]


VAR = event("Var", "Goal cancelled", "Raphinha", 22)


def test_one_answer_with_var_is_enough():
    known = Known()
    assert known.hears([1, 0], goal("Raphinha", 20), minute=21) == [("goal:501:1-0", "Raphinha 20’")]
    assert known.hears([0, 0], VAR, minute=23) == [] and known.score == [0, 0]
    assert known.hears([1, 0], VAR, goal("Lamine Yamal", 26), minute=27) == [("goal:501:1-0:1", "Lamine Yamal 26’")]


def test_var_and_a_new_goal_in_one_answer():
    known = Known()
    known.hears([1, 0], goal("Raphinha", 20), minute=21)
    assert known.hears([1, 0], VAR, goal("Raphinha", 25), minute=27) == [("goal:501:1-0:1", "Raphinha 25’")]


def test_var_against_a_goal_that_was_never_told():
    known = Known()
    known.hears([1, 0], goal("Raphinha", 20), minute=21)
    assert known.hears([1, 0], goal("Raphinha", 20), event("Var", "Goal cancelled", "Lamine Yamal", 25), minute=26) == [] and known.score == [1, 0]


def test_a_goal_that_was_entered_late():
    """The new one is the older one. The other isn't sent again."""
    known = Known()
    known.hears([1, 0], goal("Raphinha", 20), minute=21)
    assert known.hears([2, 0], goal("Lamine Yamal", 14), goal("Raphinha", 20), minute=23) == [("goal:501:2-0", "Lamine Yamal 14’")]


def test_own_goals_that_can_be_read_in_two_ways():
    known = Known()
    both = [goal("Tchouaméni", 18, HOME, detail="Own Goal"), goal("Pau Cubarsí", 20, AWAY, detail="Own Goal")]
    assert known.hears([1, 1], *both, minute=21) == [] and known.score == [0, 0]


def test_var_and_another_goal_between_two_answers(db, monkeypatch):  # noqa: F811
    n, _ = night(db, monkeypatch, Goal(20, "home", "Raphinha", var=2), Goal(24, "home", "Lamine Yamal"), list_behind=9)
    monkeypatch.setattr(live_events, "LEAST", minutes(5))
    n.go()
    assert n.goals()[-1] in ("501:1-0", "501:1-0:1") and lines(db)[-1][1].startswith("Lamine Yamal 24’") and len(lines(db)) == len(n.goals()) <= 2


@pytest.mark.parametrize("still_there", [True, False])
def test_var_before_it_was_told(evening, api, football, still_there):  # noqa: F811
    evening.play(0, 0)
    var = event("Var", "Goal Disallowed - offside", "Raphinha", 31)
    api.games[9001] |= {"goals": {"home": int(still_there), "away": 0}, "events": [goal("Raphinha", 31), var] if still_there else [var]}
    assert evening.look() | evening.look() | evening.look() == {}
    football.is_now("IN_PLAY", 1, 0)  # if football-data.org has it, it is told as ever
    assert list(evening.look()) == ["goal:501:1-0"]


def test_var_when_the_requests_are_used_up_after_the_goal(db, monkeypatch):  # noqa: F811
    """Nobody says that it was taken back, and football-data.org never had it. After 15 minutes that is certain, and the next one is told."""
    n, game = night(db, monkeypatch, Goal(20, "home", "Raphinha", var=3, shown=False), Goal(50, "home", "Lamine Yamal"))
    n.go(game.at(22.5))
    assert n.goals() == ["501:1-0"]
    n.watcher.events.state["left"] = 10
    n.api.status = 500
    n.go()
    assert n.goals() == ["501:1-0", "501:1-0:1"] and n.lateness()[0] < 9


def test_api_football_loses_a_goal_without_var(evening, api, football):  # noqa: F811
    """Once is nothing, twice is taken back."""
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31)]}
    assert evening.look() | evening.look() | evening.look() == {"goal:501:1-0": ALL}
    api.games[9001] |= {"goals": {"home": 0, "away": 0}, "events": []}
    asked = len(api.asked)
    while len(api.asked) == asked:
        evening.look()
    assert evening_state(evening.db)["score"] == [1, 0]
    while len(api.asked) == asked + 1:
        evening.look()
    assert evening_state(evening.db)["score"] == [0, 0]


def test_the_same_answer_twice_is_one_answer(evening, api, monkeypatch):  # noqa: F811
    """A red card can't be sent, so the next looks go through the same answer again."""
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31)]}
    assert evening.look() | evening.look() | evening.look() == {"goal:501:1-0": ALL}
    api.games[9001] |= {"goals": {"home": 0, "away": 0}, "events": [red("Vini Jr.", 32)]}
    monkeypatch.setattr(live_events, "LEAST", minutes(9))
    monkeypatch.setattr(live_events, "red_alert", lambda *a: 1 / 0)
    asked = len(api.asked)
    while len(api.asked) == asked:
        evening.look()
    evening.look(), evening.look(), evening.look()
    assert len(api.asked) == asked + 1 and evening_state(evening.db)["score"] == [1, 0]


def test_a_corrected_scorer_is_no_new_goal(evening, api, football):  # noqa: F811
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31)]}
    assert evening.look() | evening.look() | evening.look() == {"goal:501:1-0": ALL}
    api.games[9001]["events"] = [goal("Lamine Yamal", 32), event("Var", "Goal cancelled", "Pau Cubarsí", 36)]
    football.is_now("IN_PLAY", 1, 0)
    assert all(evening.look() == {} for _ in range(8))


# -- when API-Football is not certain -----------------------------------------------------------------------------------------
def test_api_football_behind_football_data(evening, api, football):  # noqa: F811
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 0, "away": 0}}
    football.is_now("IN_PLAY", 1, 0)
    assert list(evening.look()) == ["goal:501:1-0"]
    assert all(evening.look() == {} for _ in range(8))
    assert (evening_state(evening.db)["score"], evening_state(evening.db)["back"]) == ([1, 0], 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31)]}
    assert all(evening.look() == {} for _ in range(4))


@pytest.mark.parametrize(
    "said",
    [
        {"goals": {"home": 1, "away": 0}, "events": []},  # the event isn't there yet
        {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31), goal("Raphinha", 33)]},
        {"goals": {"home": 1, "away": 0}, "events": [goal("Vini Jr.", 31, AWAY)]},
        {"goals": {"home": None, "away": None}, "events": [goal("Raphinha", 31)]},
        {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 5)]},  # long ago
        {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31), event("Var", "Goal cancelled", "Raphinha", 31)]},
    ],
)
def test_not_certain(evening, api, football, said):  # noqa: F811
    evening.play(0, 0)
    api.games[9001] |= said
    assert evening.look() | evening.look() | evening.look() == {}
    football.is_now("IN_PLAY", 1, 0)
    assert list(evening.look()) == ["goal:501:1-0"]


@pytest.mark.parametrize("short", ["P", "FT", "AET", "PEN", "NS", "SUSP", "PST", None])
def test_only_in_play_and_never_during_penalties(short):
    found = {"fixture": 1, "home": HOME, "away": AWAY}
    item = {
        "fixture": {"id": 1, "periods": {}, "status": {"short": short, "elapsed": 33}}, "goals": {"home": 1, "away": 0},
        "teams": {"home": {"id": HOME}, "away": {"id": AWAY}}, "events": [goal("Raphinha", 31)],
    }  # fmt: skip
    assert reading(item, found, KICKOFF) is None
    item["fixture"]["status"]["short"] = "ET"
    assert reading(item, found, KICKOFF)["score"] == [1, 0]
    assert reading({**item, "teams": {"home": {"id": AWAY}, "away": {"id": HOME}}, "goals": {"home": 0, "away": 1}}, found, KICKOFF)["score"] == [1, 0]


def test_penalties_for_football_data_are_enough(evening, api, football):  # noqa: F811
    evening.play(1, 1)
    football.is_now("PENALTY_SHOOTOUT", 3, 2, duration="PENALTY_SHOOTOUT")
    evening.look(), evening.look()  # it isn't in the feed any more: the list says why
    api.games[9001] |= {"goals": {"home": 2, "away": 1}, "events": [goal("Raphinha", 5), goal("Raphinha", 31), goal("Rodrygo", 9, AWAY)]}
    assert all(evening.look() == {} for _ in range(6))


def test_a_late_kick_off_is_told_once_and_a_match_long_on_is_not(db, monkeypatch):  # noqa: F811
    n, _ = night(db, monkeypatch, behind=7)
    n.go()
    assert [k for _, k in n.sent if k.startswith("live:")] == ["live:501"] and n.kickoffs()[0] < 4


# -- nothing twice, nothing lost ------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("name", ["_save", "send", "_load"])
def test_if_something_fails_the_goal_comes_a_minute_later_and_once(evening, api, football, monkeypatch, name):  # noqa: F811
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31)]}
    module, once = (match_alerts if name == "send" else live_watcher), []
    real, take = getattr(module, name), live_watcher.LiveWatcher._tell

    async def tell(self, answer, now):
        def fails(*a):
            once.append(1)
            raise RuntimeError("no database")

        if not once:
            monkeypatch.setattr(module, name, fails)
        try:
            return await take(self, answer, now)
        finally:
            monkeypatch.setattr(module, name, real)

    monkeypatch.setattr(live_watcher.LiveWatcher, "_tell", tell)
    sent = [k for _ in range(6) for k in evening.look()]
    assert once and sent == ["goal:501:1-0"] and evening_state(evening.db)["score"] == [1, 0]


def test_another_server_saves_in_the_same_moment(evening, api, monkeypatch):  # noqa: F811
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31)]}
    real, calls = live_watcher.take_events, []

    def meanwhile(state, answer, now):
        calls.append(1)
        if len(calls) == 1:
            row = next(r for r in evening.db.tables["notifier_state"] if r["key"] == live_watcher.STATE)
            row["updated_at"] = (now + timedelta(seconds=1)).isoformat()
        return real(state, answer, now)

    monkeypatch.setattr(live_watcher, "take_events", meanwhile)
    sent = [k for _ in range(3) for k in evening.look()]
    assert sent == ["goal:501:1-0"] and evening_state(evening.db)["score"] == [1, 0]
    assert evening.watcher._shown(live_watcher._load()[0]["value"], True, evening.football.now)[1] == "1 match is live. 1 goal sent in the last 24 hours."


def test_what_the_server_before_this_one_has_saved(evening, api, football, db):  # noqa: F811
    evening.play(1, 0)
    row = next(r for r in db.tables["notifier_state"] if r["key"] == live_watcher.STATE)
    row["value"]["matches"]["501"] = {k: row["value"]["matches"]["501"][k] for k in ("score", "at", "back", "on", "kickoff")}
    evening.restart()
    football.is_now("IN_PLAY", 1, 1)
    assert evening.look() == {"goal:501:1-1": ALL}


def test_switched_off_for_everyone(evening, api, db):  # noqa: F811
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 31)]}
    db.table("notifier_state").upsert({"key": match_alerts.SWITCH, "value": False}, on_conflict="key").execute()
    assert all(evening.look() == {} for _ in range(5))


# -- the site shows what the notification said -------------------------------------------------------------------------------------
class Site:
    def __init__(self, football):  # noqa: F811
        self.football = football

    def __getattr__(self, name):
        calls = {
            "live": lambda s: routes.live_matches(s), "page": lambda s: routes.match_detail(501, s), "team": lambda s: routes.team_matches(81, None, 10, s),
            "days": lambda s: routes.list_matches(KICKOFF.date(), KICKOFF.date(), None, None, s),
        }  # fmt: skip
        answer = asyncio.run(calls[name](self.football.svc))
        match = answer["match"] if name == "page" else next((m for m in answer["matches"] if m["id"] == 501), None)
        return match and (match["status"], match["score"]["home"], match["score"]["away"])


@pytest.fixture
def site(football, monkeypatch):  # noqa: F811
    real = football._answer

    def answer(request):
        if "/teams/" in request.url.path:
            return httpx.Response(200, json={"matches": list(football.games.values())})
        return httpx.Response(404) if "head2head" in request.url.path else real(request)

    football._answer = answer
    football.restart()
    return Site(football)


def test_the_site_has_the_score_that_was_told(evening, api, football, site, db):  # noqa: F811
    evening.watcher = LiveWatcher(football.svc)
    api.provider()
    evening.watcher = LiveWatcher(football.svc)
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 0, "away": 1}, "events": [goal("Rodrygo", 31, AWAY)]}
    while not evening.look():
        pass
    told_at = football.now
    everywhere = lambda: {site.live, site.page, site.team, site.days}  # noqa: E731
    assert everywhere() == {("live", 0, 1)}
    # Not what is saved, nor what counts results
    assert all(m["score"]["fullTime"] == {"home": 0, "away": 0} for e in football.svc.cache._memory.values() if isinstance(e.payload, dict) for m in e.payload.get("matches", []))
    assert asyncio.run(football.svc.match(501))["score"]["away"] == 0
    evening.restart()  # it is there again after the first look
    evening.look()
    assert everywhere() == {("live", 0, 1)}
    football.now = told_at + minutes(14.9)
    assert everywhere() == {("live", 0, 1)}
    football.now = told_at + minutes(15.1)
    assert everywhere() == {("live", 0, 0)}


def test_the_site_once_football_data_has_more_and_after_the_end(evening, api, football, site):  # noqa: F811
    evening.restart()
    evening.play(0, 0)
    football.is_now("IN_PLAY", 1, 0)
    while not evening.look():
        pass
    football.is_now("IN_PLAY", 2, 1)
    football.now += minutes(1.1)
    assert {site.live, site.page, site.days} == {("live", 2, 1)}
    football.is_now("FINISHED", 0, 0)  # as if the goals had been taken back: the end is what football-data.org says
    football.now += minutes(1.1)
    assert (site.live, site.page) == (None, ("finished", 0, 0))


def test_the_site_after_a_goal_was_taken_back(db, monkeypatch):  # noqa: F811
    n, game = night(db, monkeypatch, Goal(20, "home", "Raphinha", var=4))
    n.go(game.at(23.5))
    assert n.goals() == ["501:1-0"] and told_scores._told[501]["news"][-1][0] == 1
    n.go(game.at(28))
    assert not any(any(new[:2]) for new in told_scores._told.get(501, {"news": []})["news"])


def test_the_site_after_an_early_kick_off(db, monkeypatch):  # noqa: F811
    """football-data.org doesn't have the match in its live feed yet, and no goal in it either."""
    n, game = night(db, monkeypatch, Goal(2, "home", "Raphinha"))
    n.go(game.at(5))
    assert n.goals() == ["501:1-0"]
    site = Site(n.football)
    assert {site.live, site.page, site.days} == {("live", 1, 0)}
    assert next(iter(n.football.games.values()))["status"] == "TIMED"
    n.go()
    assert (site.live, site.page) == (None, ("finished", 1, 0))


@pytest.mark.parametrize(("status", "raw", "duration"), [("finished", "FINISHED", "REGULAR"), ("postponed", "POSTPONED", None), ("suspended", "SUSPENDED", "REGULAR"), ("live", "PENALTY_SHOOTOUT", "PENALTY_SHOOTOUT")])
def test_never_these(monkeypatch, status, raw, duration):
    monkeypatch.setattr(told_scores, "_told", {1: {"match": None, "news": [[3, 3, datetime(2100, 1, 1, tzinfo=timezone.utc).timestamp()]]}})
    match = {"id": 1, "status": status, "status_raw": raw, "score": {"home": 1, "away": 0, "duration": duration}}
    before = copy.deepcopy(match)
    assert told_scores.at_least({"match": match})["match"] == before
    live = {**match, "status": "live", "status_raw": "IN_PLAY", "score": {"home": 1, "away": 4, "duration": "REGULAR"}}
    assert told_scores.at_least({"match": live})["match"]["score"] == {"home": 3, "away": 4, "duration": "REGULAR"} and live["score"]["home"] == 1


def test_only_the_routes_that_show_matches_use_it():
    """Grading, the League, predictions and tables ask football-data.org's own score."""
    import pathlib

    app = pathlib.Path(told_scores.__file__).parents[1]
    using = {str(p.relative_to(app)) for p in app.rglob("*.py") if "told_scores" in p.read_text()}
    assert using == {"routers/football.py", "services/live_watcher.py"}


def test_red_cards_have_the_score_that_was_just_told(evening, api):  # noqa: F811
    evening.play(0, 0)
    api.games[9001] |= {"goals": {"home": 1, "away": 0}, "events": [goal("Raphinha", 30), red("Vini Jr.", 31)]}
    sent = [k for _ in range(3) for k in evening.look()]
    assert sent == ["goal:501:1-0", "red:501:11"]
    assert evening.last()["body"] == "31’ · Barça 1–0 Real Madrid · La Liga"
