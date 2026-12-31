"""Red cards and scorers from API-Football: made-up answers, never the live service."""

import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest

from app.services import jobs, live_events, live_watcher, match_alerts, match_watches, notifier
from app.services.live_events import DAY_STARTS, LEAGUES, find, interval, minutes_to_come, red_cards, scorer
from app.services.live_watcher import LiveWatcher
from app.services.providers import ApiFootballProvider, ProviderError
from tests.fake_supabase import FakeSupabase
from tests.live_alerts_db import BARCA, KICKOFF, MADRID, Football, add_sql

FAN, FOLLOWER, PLAYER_FAN, ASKED, NOBODY = "fan", "follower", "player-fan", "asked", "nobody"
KEY = "secret-key-for-tests"
HOME, AWAY = 529, 541  # their ids


def event(kind, detail, player, minute, team=HOME, extra=None, comments=None, name=None):
    ids = {"Raphinha": 1, "Lamine Yamal": 2, "Pau Cubarsí": 3, "Vini Jr.": 11, "Rodrygo": 12, "Tchouaméni": 13}
    return {
        "time": {"elapsed": minute, "extra": extra}, "team": {"id": team, "name": "x"}, "player": {"id": ids.get(player, player), "name": name or player},
        "assist": {"id": None, "name": None}, "type": kind, "detail": detail, "comments": comments,
    }  # fmt: skip


def goal(player, minute, team=HOME, detail="Normal Goal", **more):
    return event("Goal", detail, player, minute, team, **more)


def red(player, minute, team=AWAY, detail="Red Card", **more):
    return event("Card", detail, player, minute, team, **more)


class ApiFootball:
    """v3 fixtures?live=…, with a budget of 100 a UTC day that starts at midnight."""

    def __init__(self, football):
        self.football, self.games, self.asked, self.status = football, {}, [], 200
        self.errors, self.headers, self.spent, self.slow = [], True, {}, False
        self.provider()

    def provider(self, key=KEY):
        self.football.svc.af = ApiFootballProvider(key, transport=httpx.MockTransport(self._answer))

    def game(self, fixture_id=9001, home=(HOME, "Barcelona"), away=(AWAY, "Real Madrid"), league=140, kickoff=KICKOFF, events=(), short="1H"):
        self.games[fixture_id] = {
            "fixture": {"id": fixture_id, "date": kickoff.isoformat(), "periods": {"first": int(kickoff.timestamp()), "second": int(kickoff.timestamp()) + 62 * 60}, "status": {"short": short, "elapsed": 1}},
            "league": {"id": league}, "teams": {"home": {"id": home[0], "name": home[1]}, "away": {"id": away[0], "name": away[1]}}, "events": list(events),
        }  # fmt: skip

    def happens(self, *events, fixture_id=9001):
        self.games[fixture_id]["events"] += events

    async def _answer(self, request):
        assert str(request.url).startswith("https://v3.football.api-sports.io/fixtures?live=") and request.headers["x-apisports-key"] == KEY
        now = self.football.now
        self.asked.append(now)
        self.leagues = request.url.params["live"].split("-")
        if self.slow:
            await asyncio.sleep(5)
        day = now.date()
        self.spent[day] = self.spent.get(day, 0) + 1
        headers = {"x-ratelimit-requests-limit": "100", "x-ratelimit-requests-remaining": str(100 - self.spent[day])} if self.headers else {}
        return httpx.Response(self.status, headers=headers, json={"errors": self.errors, "results": len(self.games), "response": [] if self.errors else [self._scored(g) for g in self.games.values()]})

    def _scored(self, game):
        """Its score is that of football-data.org, unless the game has its own: these tests are about names and cards. For goals that it knows
        first see test_faster_goals.py."""
        ours = self.football.games.get(501 if game["fixture"]["id"] == 9001 else game["fixture"]["id"])
        return {"goals": ours["score"]["fullTime"] if ours else {"home": None, "away": None}, **game}


class Evening:
    """The live watcher, look after look."""

    def __init__(self, db, football, api):
        self.db, self.football, self.api = db, football, api
        self.watcher = LiveWatcher(football.svc)

    def restart(self):
        self.football.restart()
        self.api.provider()
        self.watcher = LiveWatcher(self.football.svc)

    def look(self, minutes=1.0):
        before = len(self.db.tables.get("notifications", []))
        self.football.now += timedelta(minutes=minutes, seconds=1)

        async def both():
            await self.watcher.look(self.football.now)
            await self.watcher.look_at_events(self.football.now)

        asyncio.run(both())
        new = {}
        for n in self.db.tables.get("notifications", [])[before:]:
            new.setdefault(n["dedupe_key"], []).append(n["user_id"])
        return {k: sorted(v) for k, v in new.items()}

    def until(self, when):
        sent = {}
        while self.football.now < when:
            sent |= self.look()
        return sent

    def play(self, *score, minute=30):
        """The match is on since kick-off, and it is now that minute."""
        self.football.now = KICKOFF - timedelta(minutes=2)
        self.look()
        self.football.now = KICKOFF
        self.football.is_now("IN_PLAY", 0, 0)
        self.look()
        self.football.is_now("IN_PLAY", *score)
        self.until(KICKOFF + timedelta(minutes=minute))
        self.api.asked.clear()

    def last(self, user=FAN):
        return [n for n in self.db.tables["notifications"] if n["user_id"] == user][-1]

    def state(self):
        return next(r["value"] for r in self.db.tables["notifier_state"] if r["key"] == live_events.STATE)

    def admin(self):
        return live_events.numbers(self.football.now)


def add_accounts(db, asked=None):
    def list_users(page, per_page):
        if asked is not None:
            asked.append(page)
        rows = db.tables["users"][(page - 1) * per_page : page * per_page]
        return [SimpleNamespace(id=u["id"], user_metadata={"favorites": u["favorites"]}) for u in rows]

    db.auth = SimpleNamespace(admin=SimpleNamespace(list_users=list_users))
    return db


@pytest.fixture
def db(monkeypatch):
    fake = add_accounts(add_sql(FakeSupabase()))
    for module in (match_alerts, match_watches, live_watcher, live_events, notifier):
        monkeypatch.setattr(module, "supabase", fake)
    fake.tables["users"] = [{"id": FAN, "favorites": {"club": {"id": 81}, "national_team": None}}, {"id": NOBODY, "favorites": {"club": {"id": 5}}}]
    fake.tables["follows"] = [
        {"id": 1, "user_id": FOLLOWER, "entity_type": "club", "entity_id": 86, "name": "Real Madrid CF", "crest": None},
        {"id": 2, "user_id": PLAYER_FAN, "entity_type": "player", "entity_id": 7, "name": "Raphinha", "crest": None, "meta": {"team_id": 81}},
    ]
    fake.tables["match_watches"] = [{"user_id": ASKED, "match_id": 501, "kickoff": KICKOFF.isoformat()}]
    return fake


@pytest.fixture
def football(monkeypatch):
    fake = Football(monkeypatch)
    fake.game()
    return fake


@pytest.fixture
def api(football):
    fake = ApiFootball(football)
    fake.game()
    return fake


@pytest.fixture
def evening(db, football, api):
    return Evening(db, football, api)


ALL = sorted([FAN, FOLLOWER, PLAYER_FAN, ASKED])


# -- red cards ---------------------------------------------------------------------------------------------------------
def test_a_red_card(evening, api, football):
    evening.play(1, 0, minute=67)
    api.happens(red("Vini Jr.", 67))
    sent = evening.look() | evening.look() | evening.look()
    assert sent == {"red:501:11": ALL}
    n = evening.last()
    assert (n["kind"], n["title"], n["body"], n["link"]) == ("goal", "Red card: Vini Jr. (Real Madrid)", "67’ · Barça 1–0 Real Madrid · La Liga", "/results/501")
    assert n["image"] == "https://crests/86.png"
    assert n["data"] == {
        "match_id": 501, "card": "red", "second_yellow": False, "player": "Vini Jr.", "minute": "67’", "side": "away",
        "home": {"name": "Barça", "crest": "https://crests/81.png"}, "away": {"name": "Real Madrid", "crest": "https://crests/86.png"},
        "score": {"home": 1, "away": 0}, "competition": "La Liga",
    }  # fmt: skip
    assert evening.admin()["sent"] == 1
    assert evening.watcher._shown({"goals": []}, True, football.now)[1].startswith("1 match is live. 0 goals")
    football.is_now("FINISHED")  # it leaves the bell with the goals
    evening.look(), evening.look()
    assert [n["title"] for n in evening.db.tables["notifications"] if n["user_id"] == FAN and n["dismissed_at"] is None] == ["FT: Barça 1–0 Real Madrid"]


def test_two_in_one_look_and_one_for_each_team(evening, api):
    evening.play(0, 0)
    api.happens(red("Vini Jr.", 30), red("Raphinha", 30, HOME))
    assert (evening.look() | evening.look()) == {"red:501:11": ALL, "red:501:1": ALL}


@pytest.mark.parametrize(
    "events",
    [
        [red("Vini Jr.", 12, detail="Yellow Card"), red("Vini Jr.", 30, detail="Second Yellow card")],
        [red("Vini Jr.", 12, detail="Yellow Card"), red("Vini Jr.", 30, detail="Yellow Card"), red("Vini Jr.", 30)],
        [red("Vini Jr.", 30, detail="Second Yellow card"), red("Vini Jr.", 30)],
        [red("Vini Jr.", 30), red("Vini Jr.", 30, detail="Second Yellow card")],
    ],
)
def test_a_second_yellow_is_one_card(evening, api, events):
    evening.play(0, 0)
    api.happens(*events)
    assert (evening.look() | evening.look()) == {"red:501:11": ALL}
    assert evening.last()["body"] == "30’ · Second yellow · Barça 0–0 Real Madrid · La Liga" and evening.last()["data"]["second_yellow"] is True


def test_the_other_kind_of_event_later_and_a_restart(evening, api):
    evening.play(0, 0)
    api.happens(red("Vini Jr.", 30))
    assert (evening.look() | evening.look()) == {"red:501:11": ALL}
    api.happens(red("Vini Jr.", 30, detail="Second Yellow card"))
    evening.restart()
    sent = {}
    for _ in range(5):
        sent |= evening.look()
    assert sent == {} and len(api.asked) >= 2


def test_if_saving_fails_nobody_gets_it_twice(evening, api, monkeypatch):
    evening.play(0, 0)
    api.happens(red("Vini Jr.", 30))
    real = live_events._save
    calls = []

    def fail(saved, state, now):
        calls.append(1)
        if len(calls) == 2:
            raise RuntimeError("no database")
        return real(saved, state, now)

    monkeypatch.setattr(live_events, "_save", fail)
    assert (evening.look() | evening.look()) == {"red:501:11": ALL}
    evening.restart()
    assert all(evening.look() == {} for _ in range(5))


def test_if_sending_fails_it_is_sent_a_minute_later_without_asking_again(evening, api, monkeypatch):
    evening.play(0, 0)
    api.happens(red("Vini Jr.", 30))
    real, asked = match_alerts.send, len(api.asked)
    monkeypatch.setattr(match_alerts, "send", lambda alerts: 1 / 0)
    while len(api.asked) == asked:
        assert evening.look() == {}
    monkeypatch.setattr(match_alerts, "send", real)
    asked = len(api.asked)
    assert evening.look() == {"red:501:11": ALL} and len(api.asked) == asked


@pytest.mark.parametrize(
    "card",
    [
        red("Vini Jr.", 30),  # too long ago
        red("Vini Jr.", 60, team=77),  # of no team in the match
        red(None, 60, name="Vini Jr."),  # nobody knows who
        red("Xabi", 60, name=None) | {"player": {"id": 99, "name": None}},
        red("Vini Jr.", 60, comments="Coach"),
        red("Vini Jr.", 60, detail="Yellow Card"),
    ],
)
def test_not_these(evening, api, card):
    evening.play(0, 0, minute=60)
    api.happens(card)
    assert evening.look() | evening.look() | evening.look() == {}


def test_not_for_a_coach_but_for_a_son_of_his(evening, api, football):
    team = {"id": 86, "name": "Real Madrid CF", "coach": {"name": "Diego Simeone"}, "squad": [{"id": 5, "name": "Giuliano Simeone"}]}
    asyncio.run(football.svc.cache.put("fd:competitions/PD/teams?", "x", {"teams": [team]}, 60))
    evening.play(0, 0)
    api.happens(red(50, 30, name="D. Simeone"), red(51, 30, name="G. Simeone"))
    assert (evening.look() | evening.look()) == {"red:501:51": ALL}


def test_a_card_that_is_taken_back(evening, api):
    evening.play(0, 0)
    api.happens(red("Vini Jr.", 30), event("Var", "Red card cancelled", "Vini Jr.", 31, AWAY))
    assert evening.look() | evening.look() == {}


def test_not_after_the_final_whistle(evening, api, football):
    evening.play(0, 0, minute=112)
    api.games[9001]["fixture"]["status"]["short"] = "FT"
    api.happens(red("Vini Jr.", 90, extra=5))
    assert evening.look() | evening.look() | evening.look() == {}  # over there, still on here
    football.is_now("FINISHED")
    assert evening.look() | evening.look() == {"result:501": ALL}
    api.games[9001]["fixture"]["status"]["short"] = "2H"
    assert evening.look() | evening.look() | evening.look() == {}


def test_the_age_over_half_time_and_in_extra_time():
    item = {"fixture": {"id": 1, "periods": {"first": int(KICKOFF.timestamp()), "second": int(KICKOFF.timestamp()) + 62 * 60}, "status": {"short": "2H", "elapsed": 48}}}
    found = {"home": HOME, "away": AWAY}

    def seen(minute, now, extra=None):
        return bool(red_cards({**item, "events": [red("Vini Jr.", minute, extra=extra)]}, found, KICKOFF + timedelta(minutes=now)))

    assert seen(44, 58) and not seen(44, 65)  # three minutes before half-time, seen after it: 21 minutes
    assert seen(45, 62, extra=2) and seen(90, 123, extra=3) and not seen(90, 127, extra=3)
    item["fixture"]["status"] = {"short": "ET", "elapsed": 110}
    assert seen(100, 140) and not seen(91, 140)


# -- who scored ---------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("scored", "line"),
    [
        (goal("Raphinha", 31), "Raphinha 31’"),
        (goal("Raphinha", 45, extra=2), "Raphinha 45+2’"),
        (goal("Raphinha", 31, detail="Penalty"), "Raphinha 31’ (pen)"),
        (goal("Tchouaméni", 31, HOME, detail="Own Goal"), "Own goal: Tchouaméni 31’"),  # under the team that got it
        (goal("Tchouaméni", 31, AWAY, detail="Own Goal"), "Own goal: Tchouaméni 31’"),  # or under his own
        (goal("Raphinha", 31, name="Dani&#39;s"), "Dani's 31’"),
    ],
)
def test_a_goal_with_its_scorer(evening, api, football, scored, line):
    evening.play(0, 0)
    api.happens(goal("Raphinha", 5, detail="Missed Penalty"), scored)
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    n = evening.last()
    assert (n["title"], n["body"]) == ("GOAL! Barça 1–0 Real Madrid", f"{line} · La Liga")
    assert (n["data"]["scorer"], n["data"]["score"], n["data"]["scored"]) == (line, [1, 0], "home")


def without_a_name(evening):
    assert evening.last()["body"] == "Barça scored · La Liga" and "scorer" not in evening.last()["data"]


@pytest.mark.parametrize(
    "events",
    [
        [],  # not there yet
        [goal("Raphinha", 10), goal("Raphinha", 31)],  # one too many
        [goal("Vini Jr.", 31, AWAY)],  # of the other side
        [goal("Raphinha", 31, team=77)],
        [goal("Raphinha", 31, detail="Something new")],
        [goal(None, 31)],
    ],
)
def test_goals_that_do_not_fit_the_score_name_nobody_and_nothing_comes_later(evening, api, football, events):
    evening.play(0, 0)
    api.happens(*events)
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    without_a_name(evening)
    api.games[9001]["events"] = [goal("Raphinha", 31)]
    assert evening.look() | evening.look() | evening.look() == {}


def test_an_own_goal_that_could_be_either_way():
    found = {"home": HOME, "away": AWAY}
    both = [goal("Raphinha", 10), goal("Tchouaméni", 20, HOME, detail="Own Goal"), goal("Pau Cubarsí", 30, AWAY, detail="Own Goal")]
    # 2-1: one own goal for each side, whichever way they are listed. The last goal of the home side is Tchouaméni's or Cubarsí's.
    assert scorer({"events": both}, found, [2, 1], "home") is None
    assert scorer({"events": both[:2]}, found, [2, 0], "home") == "Own goal: Tchouaméni 20’"
    assert scorer({"events": both[:2]}, found, [1, 1], "away") == "Own goal: Tchouaméni 20’"
    assert scorer({"events": both[:2]}, found, [1, 1], "home") == "Raphinha 10’"


def test_a_goal_taken_back_and_another_one_with_the_same_score(evening, api, football):
    evening.play(0, 0)
    api.happens(goal("Raphinha", 31))
    football.is_now("IN_PLAY", 1, 0)
    evening.look()
    assert evening.last()["body"] == "Raphinha 31’ · La Liga"
    api.games[9001]["events"] = [event("Var", "Goal cancelled", "Raphinha", 32)]
    football.is_now("IN_PLAY", 0, 0)
    assert evening.look() | evening.look() | evening.look() == {}
    football.is_now("IN_PLAY", 1, 0)
    api.happens(goal("Lamine Yamal", 34))
    assert evening.look() | evening.look() == {"goal:501:1-0:1": ALL}
    assert evening.last()["body"] == "Lamine Yamal 34’ · La Liga"


def test_a_goal_taken_back_with_no_requests_left_does_not_name_the_wrong_one(evening, api, football):
    evening.play(0, 0)
    api.happens(goal("Raphinha", 31))
    football.is_now("IN_PLAY", 1, 0)
    evening.look()
    football.is_now("IN_PLAY", 0, 0)
    evening.look(), evening.look(), evening.look()
    evening.watcher.events.state["left"] = 10
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() | evening.look() == {"goal:501:1-0:1": ALL}
    without_a_name(evening)


def test_both_teams_scored(evening, api, football):
    evening.play(0, 0)
    api.happens(goal("Raphinha", 31), goal("Vini Jr.", 31, AWAY))
    football.is_now("IN_PLAY", 1, 1)
    evening.look()
    assert evening.last()["body"] == "Both teams scored · La Liga"


def test_kicks_of_a_shoot_out_are_no_goals():
    kicks = [goal("Raphinha", 120, detail="Penalty", comments="Penalty Shootout", extra=1)]
    assert scorer({"events": [goal("Raphinha", 31), *kicks]}, {"home": HOME, "away": AWAY}, [1, 0], "home") == "Raphinha 31’"


# -- finding the match -----------------------------------------------------------------------------------------------------
def ours(home, away, code="PD", kickoff=KICKOFF):
    team = lambda t: {"id": 1, "name": t[0], "short_name": t[1]}  # noqa: E731
    return {"id": 1, "utc_date": kickoff.isoformat(), "competition": {"code": code}, "home_team": team(home), "away_team": team(away)}


def theirs(home, away, league=140, kickoff=KICKOFF, fixture_id=7):
    return {"fixture": {"id": fixture_id, "date": kickoff.isoformat()}, "league": {"id": league}, "teams": {"home": {"id": 10, "name": home}, "away": {"id": 20, "name": away}}}


CITY, REAL, ATLETI = ("Manchester City FC", "Man City"), ("Real Madrid CF", "Real Madrid"), ("Club Atlético de Madrid", "Atleti")


@pytest.mark.parametrize(
    ("home", "away", "names"),
    [
        (("FC Barcelona", "Barça"), REAL, ("Barcelona", "Real Madrid")),
        (ATLETI, ("Athletic Club", "Athletic"), ("Atletico Madrid", "Athletic Club")),
        (("FC Bayern München", "Bayern"), ("1. FC Köln", "1. FC Köln"), ("Bayern München", "1. FC Köln")),
        (("Wolverhampton Wanderers FC", "Wolverhampton"), CITY, ("Wolves", "Manchester City")),
        (("Stade Rennais FC 1901", "Stade Rennais"), ("Paris Saint-Germain FC", "PSG"), ("Rennes", "Paris Saint Germain")),
        (("FK Bodø/Glimt", "Bodø/Glimt"), ("FC København", "København"), ("Bodo/Glimt", "FC Copenhagen")),
        (("RCD Espanyol de Barcelona", "Espanyol"), ("FC Barcelona", "Barça"), ("Espanyol", "Barcelona")),
        (("Royale Union Saint-Gilloise", "Union SG"), ("FC Internazionale Milano", "Inter"), ("Union St. Gilloise", "Inter")),
    ],
)
def test_names_that_are_written_differently(home, away, names):
    assert find(ours(home, away), [theirs(*names)]) == {"fixture": 7, "home": 10, "away": 20}
    assert find(ours(home, away), [theirs(*names[::-1])]) == {"fixture": 7, "home": 20, "away": 10}  # on neutral ground


@pytest.mark.parametrize(
    "item",
    [
        theirs("Atletico Madrid", "Manchester United"),  # a word of each name, and still another match
        theirs("Real Madrid", "Manchester United"),
        theirs("Real Madrid", "Manchester City", league=2),
        theirs("Real Madrid", "Manchester City", kickoff=KICKOFF + timedelta(hours=4)),
        theirs("Real Madrid", None),
        {"fixture": {"id": 7}, "teams": None},
        {},
    ],
)
def test_another_match(item):
    assert find(ours(REAL, CITY), [item]) is None


def test_two_that_fit_equally_well():
    assert find(ours(REAL, CITY), [theirs("Real Madrid", "Manchester City"), theirs("Real Madrid", "Manchester City", fixture_id=8)]) is None


@pytest.mark.parametrize("missing", [True, False])
def test_a_match_that_is_not_there_or_another_one_sends_nothing(evening, api, football, missing):
    api.games.clear()
    if not missing:
        api.game(away=(530, "Atletico Madrid"))
    evening.play(0, 0)
    for g in api.games.values():
        g["events"] += [red("Vini Jr.", 30, team=530), goal("Raphinha", 30)]
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    without_a_name(evening)
    assert evening.look() | evening.look() == {}
    assert evening.admin()["unmatched"] == ["Barça vs Real Madrid"]
    api.games.clear()
    api.game()
    evening.look(), evening.look(), evening.look()
    assert evening.admin()["unmatched"] == []


def test_a_match_once_found_is_remembered(evening, api):
    evening.play(0, 0)
    api.games[9001]["teams"]["home"]["name"] = "Something else"
    evening.restart()
    api.happens(red("Vini Jr.", 30))
    assert evening.look() | evening.look() | evening.look() == {"red:501:11": ALL}


# -- when it can't answer ----------------------------------------------------------------------------------------------------
def test_without_a_key_everything_is_as_before(evening, api, football, db):
    api.provider(key=None)
    evening.watcher = LiveWatcher(football.svc)
    evening.play(0, 0)
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    without_a_name(evening)
    assert api.asked == [] and not any(r["key"] == live_events.STATE for r in db.tables["notifier_state"])


@pytest.mark.parametrize(
    ("answer", "says"),
    [
        ({"status": 500}, "An error came back (status 500)."),
        ({"status": 429}, "Too many requests."),
        ({"status": 403}, "The key isn’t accepted."),
        ({"errors": {"rateLimit": "Too many requests. Your rate limit is 10 requests per minute."}}, "Too many requests in one minute."),
        ({"errors": {"token": f"Error/Invalid key {KEY}"}}, "The key isn’t accepted."),
        ({"errors": ["odd"]}, "An error came back (status 200)."),
        ({"slow": True}, "No answer in time."),
    ],
)
def test_an_error_leaves_the_goal_as_it_is(evening, api, football, monkeypatch, caplog, answer, says):
    evening.play(0, 0)
    api.happens(goal("Raphinha", 31), red("Vini Jr.", 31))
    for name, value in answer.items():
        setattr(api, name, value)
    monkeypatch.setattr(live_events, "QUICK", 0.05)
    monkeypatch.setattr(live_events, "PATIENCE", 0.05)
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    without_a_name(evening)
    shown = evening.admin()["answer"]
    assert (shown["ok"], shown["text"]) == (False, says)
    assert KEY not in caplog.text and KEY not in str(evening.db.tables)
    api.status, api.errors, api.slow = 200, [], False
    assert evening.look() | evening.look() | evening.look() == {"red:501:11": ALL}
    assert evening.admin()["answer"]["text"] == "1 match in play."


def test_no_requests_left_today_stops_until_the_next_day(evening, api):
    evening.play(0, 0)
    api.errors, api.headers = {"requests": "You have reached the request limit for the day"}, False
    for _ in range(10):
        evening.look()
    assert len(api.asked) == 1
    assert (evening.admin()["left"], evening.admin()["answer"]["text"]) == (0, "No requests left today.")


def test_an_error_with_status_200_counts_as_one_in_the_log(football):
    api, rows = ApiFootball(football), []
    api.errors = {"token": f"Invalid {KEY}"}
    provider = ApiFootballProvider(KEY, transport=httpx.MockTransport(api._answer), request_logger=rows.append)
    with pytest.raises(ProviderError):
        asyncio.run(provider.live([140]))
    assert [(r["provider"], r["endpoint"], r["ok"], r["error"]) for r in rows] == [("api-football", "fixtures", False, "The key isn’t accepted.")]


def test_nothing_here_can_stop_the_watcher(evening, football, monkeypatch):
    evening.play(0, 0)
    for name in ("_load", "_save", "scorer", "_asked_for"):
        monkeypatch.setattr(live_events, name, lambda *a: 1 / 0)
    football.is_now("IN_PLAY", 1, 0)
    assert evening.look() == {"goal:501:1-0": ALL}
    without_a_name(evening)


# -- when it asks ---------------------------------------------------------------------------------------------------------------
def test_only_while_somebody_would_get_it(evening, api, db):
    db.tables["users"], db.tables["match_watches"] = [{"id": NOBODY, "favorites": {"club": {"id": 5}}}], []
    db.tables["follows"] = [{"id": 1, "user_id": NOBODY, "entity_type": "player", "entity_id": 7, "meta": {"team_id": 9}}]
    evening.play(0, 0)
    assert api.asked == [] and evening.admin()["used"] == 0
    db.tables["match_watches"] = [{"user_id": ASKED, "match_id": 501}]  # noticed within 5 minutes
    evening.until(evening.football.now + timedelta(minutes=6))
    assert len(api.asked) in (1, 2, 3)


def test_not_for_people_who_switched_it_off(evening, api, db):
    db.tables["notification_prefs"] = [{"user_id": who, "prefs": {"goal": False}} for who in ALL]
    evening.play(0, 0)
    assert evening.admin()["used"] == 0


def test_every_two_minutes_and_not_at_half_time(evening, api, football):
    """Its own answers say when that is, as football-data.org is minutes behind."""
    evening.play(0, 0, minute=45)
    status = api.games[9001]["fixture"]["status"]
    status["short"] = "HT"
    evening.until(KICKOFF + timedelta(minutes=48))
    api.asked.clear()
    football.is_now("PAUSED")
    evening.until(KICKOFF + timedelta(minutes=59))
    assert api.asked == []
    status["short"] = "2H"
    evening.until(KICKOFF + timedelta(minutes=80))
    gaps = [b - a for a, b in zip(api.asked, api.asked[1:])]
    assert len(gaps) >= 7 and min(gaps) >= timedelta(minutes=2) and max(gaps) <= timedelta(minutes=3, seconds=5)
    assert api.leagues == [str(i) for i in LEAGUES.values()]


def test_a_goal_asks_at_once_but_never_twice_a_minute(evening, api, football):
    evening.play(0, 0)
    while evening.look() == {} and not api.asked:
        pass
    api.asked.clear()
    api.happens(goal("Raphinha", 31))
    football.is_now("IN_PLAY", 1, 0)
    evening.look()  # 61 seconds after the last one
    assert len(api.asked) == 1 and evening.last()["body"].startswith("Raphinha")
    api.happens(goal("Raphinha", 32))
    football.is_now("IN_PLAY", 2, 0)
    football.limiter.window = 0
    evening.look(0.5)  # 31 seconds later: the football data's copy is from before, so it is still 1-0
    evening.look(0.5)
    assert evening.last()["title"] == "GOAL! Barça 2–0 Real Madrid"
    assert all(b - a > timedelta(seconds=60) for a, b in zip(api.asked, api.asked[1:]))


def test_who_gets_alerts_is_read_once_an_hour_also_after_a_restart(evening, db):
    pages = []
    add_accounts(db, pages)
    evening.play(0, 0, minute=20)
    evening.restart()
    evening.until(KICKOFF + timedelta(minutes=40))
    assert pages == [1]
    evening.until(KICKOFF + timedelta(minutes=70))
    assert pages == [1, 1]
    assert evening.state()["teams"]["clubs"] == [5, 81, 86] and FAN not in str(evening.state())


def test_two_servers_ask_once(evening, api, football):
    evening.play(0, 0)
    other = LiveWatcher(football.svc)
    asyncio.run(other.look(football.now)), asyncio.run(other.look_at_events(football.now))
    evening.look(3), evening.look(3)
    api.asked.clear()
    now = football.now = football.now + timedelta(minutes=3)
    other.events.row, other.events.state = evening.watcher.events.row | {}, {**evening.watcher.events.state}

    async def at_once():
        for w in (evening.watcher, other):
            await w.look(now)
            await w.look_at_events(now)

    asyncio.run(at_once())
    assert len(api.asked) == 1


# -- the budget -------------------------------------------------------------------------------------------------------------------
def test_the_interval():
    def at(*hours):
        return [{"utc_date": (KICKOFF.replace(hour=0) + timedelta(hours=h)).isoformat()} for h in hours]

    noon = KICKOFF.replace(hour=12)
    assert minutes_to_come(at(12), noon) == 115 and minutes_to_come(at(12, 12, 13), noon) == 175 and minutes_to_come(at(9), noon) == 10
    assert minutes_to_come(at(23), noon) == 62  # until the day ends
    assert interval(at(12), 100, noon) == timedelta(minutes=2)
    assert interval(at(12, 14, 16, 18, 20), 100, noon) == timedelta(minutes=575 / 90)
    assert interval(at(12), 11, noon) == timedelta(minutes=115)
    assert interval(at(12), 10, noon) is None


SATURDAY = {
    "PL": (12.5, 15, 15, 15, 15, 17.5, 20), "PD": (13, 15.25, 17.5, 20), "BL1": (14.5, 14.5, 14.5, 14.5, 14.5, 17.5),
    "SA": (14, 17, 19.75), "FL1": (16, 18, 20.08),
}  # fmt: skip


def a_day(db, monkeypatch, kickoffs, people, restart_at=()):
    """A day with these matches and a goal in each every 35 minutes. Returns when API-Football was asked, and what is left."""
    clubs = 2 * sum(map(len, kickoffs.values()))
    db.tables["users"] = [{"id": f"u{i}", "favorites": {"club": {"id": 1000 + i % clubs}}} for i in range(people)]
    db.tables["follows"], db.tables["match_watches"] = [], []
    monkeypatch.setattr(match_alerts, "send", lambda alerts: {a["key"]: 1 for a in alerts})  # the database does this
    start = datetime(2026, 12, 26, tzinfo=timezone.utc)
    football = Football(monkeypatch, start + timedelta(hours=min(map(min, kickoffs.values()))) - timedelta(minutes=10))
    api = ApiFootball(football)
    games = [(code, start + timedelta(hours=h)) for code, hours in kickoffs.items() for h in hours]
    for i, (code, at) in enumerate(games):
        football.game(i, (1000 + 2 * i, f"Homestead{i}", f"Homestead{i}"), (1001 + 2 * i, f"Awayville{i}", f"Awayville{i}"), at, code=code)
        api.game(i, (2 * i, f"Homestead{i}"), (2 * i + 1, f"Awayville{i}"), LEAGUES[code], at)
    evening = Evening(db, football, api)
    end = max(at for _, at in games) + timedelta(minutes=115)
    while football.now < end:
        for i, (_, at) in enumerate(games):
            minute = (football.now - at).total_seconds() / 60
            if minute >= 0:
                status = "FINISHED" if minute > 110 else "PAUSED" if 47 < minute < 62 else "IN_PLAY"
                football.is_now(status, int(max(min(minute, 110) - i, 0) // 35), 0, match_id=i)
                if minute > 110:
                    api.games.pop(i, None)
                else:
                    api.games[i]["fixture"]["status"] = {"short": {"PAUSED": "HT"}.get(status, "1H" if minute < 50 else "2H"), "elapsed": int(min(minute, 90))}
        evening.look()
        if any(at <= football.now < at + timedelta(minutes=1) for at in restart_at):
            evening.restart()
    return api.asked, evening.admin()


def test_a_day_with_one_match(db, monkeypatch):
    asked, shown = a_day(db, monkeypatch, {"PD": (20,)}, 20)
    print("one match:", len(asked), shown)
    assert 30 <= len(asked) <= 55 and shown["left"] == 100 - len(asked)


def test_a_full_saturday(db, monkeypatch):
    asked, shown = a_day(db, monkeypatch, SATURDAY, 200)
    print("Saturday:", len(asked), shown)
    assert len(asked) <= 90 and shown["left"] >= 10
    end = datetime(2026, 12, 26, 21, 55, tzinfo=timezone.utc)  # it lasts until the last match ends, and no card gets too old to be sent
    gaps = [b - a for a, b in zip(asked, [*asked[1:], end])]
    print("longest gap:", max(gaps), "average:", sum(gaps, timedelta()) / len(gaps))
    assert max(gaps) <= timedelta(minutes=16)


def test_five_thousand_accounts_cause_no_more_requests_than_five(db, monkeypatch):
    few = a_day(db, monkeypatch, {"PD": (13, 20)}, 5)[0]
    db.tables["notifier_state"] = []
    many = a_day(db, monkeypatch, {"PD": (13, 20)}, 5000)[0]
    assert few == many


def test_a_new_day_during_a_match(evening, api, football, db):
    late = KICKOFF.replace(hour=23)
    football.game(kickoff=late)
    api.games.clear()
    api.game(kickoff=late)
    api.spent[late.date()] = 88
    football.now = late
    football.is_now("IN_PLAY", 0, 0)
    evening.until(late + timedelta(minutes=45))
    assert len(api.asked) <= 2 and evening.admin()["left"] >= 10
    evening.until(late + timedelta(hours=1) + DAY_STARTS - timedelta(minutes=1))
    api.asked.clear()
    evening.until(late + timedelta(minutes=82))
    assert 7 <= len(api.asked) <= 11 and evening.admin()["used"] == len(api.asked)
    api.happens(red("Vini Jr.", 65))
    assert evening.look() | evening.look() | evening.look() == {"red:501:11": ALL}


def test_the_numbers_of_a_day_that_is_over(evening, football):
    evening.play(0, 0)
    assert evening.admin()["used"] > 5
    football.now += timedelta(days=1)
    assert (evening.admin()["used"], evening.admin()["left"], evening.admin()["reserve"]) == (0, 100, 10)


def test_the_panel(evening, api, monkeypatch):
    from fastapi.testclient import TestClient

    from app.core.security import get_current_user
    from app.main import app

    evening.play(0, 0)
    monkeypatch.setattr(live_events, "datetime", type("Now", (datetime,), {"now": classmethod(lambda cls, tz=None: evening.football.now)}))
    for role, status in (("user", 403), ("admin", 200)):
        app.dependency_overrides[get_current_user] = lambda role=role: {"id": "u1", "app_metadata": {"role": role}}
        answer = TestClient(app).get("/api/v1/admin/jobs")
        assert answer.status_code == status
    app.dependency_overrides.clear()
    shown = answer.json()["live_events"]
    assert shown == {"ready": False, "used": 100 - shown["left"], "left": shown["left"], "reserve": 10, "answer": shown["answer"], "unmatched": [], "sent": 0}
    assert shown["left"] < 90 and shown["answer"]["text"] == "1 match in play."
    monkeypatch.setenv("API_FOOTBALL_KEY", KEY)
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {"role": "admin"}}
    answer = TestClient(app).get("/api/v1/admin/jobs")
    app.dependency_overrides.clear()
    assert answer.json()["live_events"]["ready"] is True and KEY not in answer.text


def test_nothing_blocks_the_server(evening, api, db):
    evening.play(0, 0)
    api.happens(red("Vini Jr.", 30))
    evening.look(), evening.look()
    assert db.loop_calls == 0


def test_the_loop_gives_goals_their_minute(football, db, monkeypatch):
    """However long API-Football takes, the next look comes a minute after the last one."""
    waits, clock = [], [0.0]

    async def look(self, now=None):
        self.known = {}

    async def slow(self, now=None):
        clock[0] += 9

    async def sleep(seconds):
        waits.append(seconds)
        if len(waits) == 3:
            raise asyncio.CancelledError

    monkeypatch.setattr(jobs, "record", lambda *a: None)
    monkeypatch.setattr(LiveWatcher, "look", look)
    monkeypatch.setattr(LiveWatcher, "look_at_events", slow)
    monkeypatch.setattr(live_watcher.asyncio, "sleep", sleep)
    monkeypatch.setattr(live_watcher, "time", SimpleNamespace(monotonic=lambda: clock[0]))
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(live_watcher.live_watcher_loop(football.svc))
    assert waits == [20, 51, 51]
