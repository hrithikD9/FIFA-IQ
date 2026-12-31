"""Changes of place come from tables without a match in play, one line per club and evening. The table of this pretend football-data moves while
matches are being played, as the real one does; the cache and the notifier are the real ones."""

import asyncio
import time
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.services import league, weekly_facts
from app.services import notifier as notifier_module
from app.services.api_cache import ApiCache
from app.services.football import FootballService, normalize_match
from app.services.notifier import Notifier
from app.services.providers import ProviderError
from app.services.settled_table import settled
from tests.fake_supabase import FakeSupabase
from tests.test_football_api import fd_match

CHELSEA, LIVERPOOL, SPURS, LEEDS, FULHAM = 61, 64, 73, 341, 63
NAMES = {CHELSEA: "Chelsea", LIVERPOOL: "Liverpool", SPURS: "Tottenham", LEEDS: "Leeds", FULHAM: "Fulham", 1: "First", 2: "Second", 3: "Third"}
PL = {"id": 2021, "name": "Premier League", "code": "PL", "type": "LEAGUE", "emblem": None}
KICKOFF = datetime(2026, 12, 31, 20, 0, tzinfo=timezone.utc)
FIVE_TWO = [(10, "a"), (30, "a"), (50, "h"), (60, "h"), (70, "h"), (80, "h"), (90, "h")]
MINUTE = timedelta(minutes=1)


class FootballData:
    """After 17 games: Chelsea 4th with 31 points, Liverpool 5th and Tottenham 6th with 30. `late`: minutes until the list says that a match is over,
    `table_late`: so many minutes the table is behind."""

    def __init__(self, late=0, table_late=0):
        self.now, self.late, self.table_late = KICKOFF - timedelta(hours=2), late, table_late
        self.games, self.asked, self.down = [], [], set()
        self.before = {1: (17, 40, 20), 2: (17, 38, 15), 3: (17, 36, 10), CHELSEA: (17, 31, 5), LIVERPOOL: (17, 30, 6), SPURS: (17, 30, 5), LEEDS: (17, 15, -10), FULHAM: (17, 20, -5)}

    def play(self, home, away, kickoff=KICKOFF, goals=(), lasts=113, status=None):
        """`status`: what it says instead from the kick-off on, for ever or until `lasts`."""
        self.games.append(SimpleNamespace(id=len(self.games) + 1, home=home, away=away, kickoff=kickoff, goals=goals, lasts=lasts, status=status))
        return self.games[-1]

    def state(self, game, at, late=0):
        minute = (at - game.kickoff) / MINUTE
        score = [sum(at <= minute for at, side in game.goals if side == s) for s in "ha"]
        if minute < 0:
            return "TIMED", None
        if game.lasts is not None and minute >= game.lasts + late:
            return "FINISHED", score
        return game.status or ("PAUSED" if 47 <= minute < 62 else "IN_PLAY"), score

    def table(self):
        rows = {team: list(row) for team, row in self.before.items()}
        for game in self.games:
            status, score = self.state(game, self.now - self.table_late * MINUTE)
            if score is None or status in ("POSTPONED", "CANCELLED"):
                continue
            for team, own, other in ((game.home, *score), (game.away, *reversed(score))):
                rows[team] = [rows[team][0] + 1, rows[team][1] + (3 if own > other else own == other), rows[team][2] + own - other]
        order = sorted(rows, key=lambda t: (-rows[t][1], -rows[t][2]))
        return [{"position": i, "team": {"id": t, "name": NAMES[t], "shortName": NAMES[t]}, "playedGames": rows[t][0], "points": rows[t][1]} for i, t in enumerate(order, 1)]

    def matches(self):
        shown = []
        for g in self.games:
            status, score = self.state(g, self.now, self.late)
            home, away = ({"id": t, "name": NAMES[t], "shortName": NAMES[t]} for t in (g.home, g.away))
            shown.append(fd_match(g.id, home, away, status, tuple(score or (0, 0)), PL, g.kickoff.strftime("%Y-%m-%dT%H:%M:%SZ")))
        return shown

    async def get(self, path, params=None):
        self.asked.append(path)
        if path in self.down:
            raise ProviderError("down")
        if path == "matches":
            return {"matches": [m for m in self.matches() if params["dateFrom"] <= m["utcDate"][:10] < params["dateTo"]]}
        code = path.split("/")[1]
        if path.endswith("/standings"):
            return {"competition": {**PL, "code": code}, "standings": [{"type": "TOTAL", "table": self.table() if code == "PL" else []}]}
        return {"matches": self.matches() if code == "PL" else [], "scorers": [], "teams": []}


class World:
    def __init__(self, monkeypatch, db):
        self.monkeypatch, self.db, self.data = monkeypatch, db, FootballData()
        self.lines = []  # (when, who, title, body)
        db.tables["follows"] = [
            {"id": 1, "user_id": "red", "entity_type": "club", "entity_id": LIVERPOOL, "name": "Liverpool", "crest": None},
            {"id": 2, "user_id": "blue", "entity_type": "club", "entity_id": CHELSEA, "name": "Chelsea", "crest": None},
        ]
        monkeypatch.setattr(time, "time", lambda: self.data.now.timestamp())
        self.server = self.start()

    def start(self):
        """A new process: nothing in memory."""
        return Notifier(FootballService(ApiCache(), SimpleNamespace(name="football_data", get=self.data.get), None), spacing_seconds=0)

    def look(self, server=None):
        before = len(self.rows)
        self.monkeypatch.setitem(league._club, "built_at", self.data.now)
        asyncio.run((server or self.server).run_once(self.data.now))
        self.lines += [(self.data.now, r["user_id"], r["title"], r["body"]) for r in self.rows[before:]]

    def until(self, end, *servers, every=5 * MINUTE):
        while self.data.now < end:
            for server in servers or (None,):
                self.look(server)
            self.data.now += every

    @property
    def rows(self):
        return [n for n in self.db.tables.get("notifications", []) if n["kind"] == "standings"]

    @property
    def said(self):
        return sorted((who, title, body) for _, who, title, body in self.lines)

    @property
    def saved(self):
        return next(r for r in self.db.tables["notifier_state"] if r["key"] == "standings:PL")


@pytest.fixture
def world(monkeypatch):
    db = FakeSupabase()
    for module in (notifier_module, league, weekly_facts):
        monkeypatch.setattr(module, "supabase", db)
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: "date,home_team,away_team,home_score,away_score,tournament\n"))
    monkeypatch.setattr(notifier_module, "refresh_model_data", lambda text, extras: (None, []))
    return World(monkeypatch, db)


RIGHT = [
    ("blue", "Chelsea down to 5th in the Premier League", "31 pts from 17 games (was 4th)"),
    ("red", "Liverpool up to 4th in the Premier League", "33 pts from 18 games (was 5th)"),
]
END = KICKOFF + 113 * MINUTE


# -- the evening of 31 December --------------------------------------------------------------------------------------------
@pytest.mark.parametrize("late, table_late", [(0, 0), (3, 8), (0, 9)])
def test_the_evening_of_31_december(world, late, table_late):
    """Liverpool are 4th at the kick-off, 6th at 0–2, and 4th after 5–2. Chelsea don't play and go down, up and down."""
    world.data.late, world.data.table_late = late, table_late
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    seen = []
    while world.data.now < KICKOFF + timedelta(hours=14):
        world.look()
        seen.append([next(r["position"] for r in world.data.table() if r["team"]["id"] == club) for club in (LIVERPOOL, CHELSEA)])
        world.data.now += MINUTE
    assert [p for i, p in enumerate(seen) if i == 0 or p != seen[i - 1]] == [[5, 4], [4, 5], [5, 4], [6, 4], [5, 4], [4, 5]]
    assert world.said == RIGHT
    assert all(END < when <= END + (late + 45) * MINUTE for when, *_ in world.lines)


def test_the_table_is_a_few_minutes_behind(world):
    """The winning goal in the last minute isn't in a table that is loaded right after the match."""
    world.data.table_late = 8
    world.data.play(LIVERPOOL, LEEDS, goals=[(111, "h")])
    world.until(END + 2 * MINUTE)
    world.data.now, world.server = END + 2 * MINUTE, world.start()
    world.until(KICKOFF + timedelta(hours=4))
    assert world.said == RIGHT


def test_a_place_announced_during_a_match_before_the_deployment_doesnt_hide_the_right_one(world):
    old = "pos:PL:64:18:4"  # "31 pts from 18 games"
    world.db.tables["notifications"] = [{"id": 1, "user_id": "red", "kind": "standings", "dedupe_key": old, "title": "Liverpool up to 4th", "created_at": KICKOFF.isoformat()}]
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + timedelta(hours=4))
    assert world.said == RIGHT and len({r["dedupe_key"] for r in world.rows}) == 3


def test_the_same_place_again_with_other_points_is_another_line(world):
    first = world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + timedelta(hours=4))
    world.data.play(CHELSEA, FULHAM, KICKOFF + timedelta(days=1), goals=[(5, "h")])
    world.data.play(LIVERPOOL, SPURS, KICKOFF + timedelta(days=2), goals=[(5, "h")])
    world.until(first.kickoff + timedelta(days=2, hours=4))
    assert [body for _, who, _, body in world.lines if who == "red"] == ["33 pts from 18 games (was 5th)", "33 pts from 18 games (was 4th)", "36 pts from 19 games (was 5th)"]


# -- several matches -------------------------------------------------------------------------------------------------------
def test_two_matches_one_after_the_other_are_one_line(world):
    world.data.play(LIVERPOOL, LEEDS, KICKOFF - timedelta(minutes=150), goals=FIVE_TWO)  # over at 19:23
    world.data.play(CHELSEA, FULHAM, goals=[(85, "a"), (88, "h")])
    world.data.now = KICKOFF - timedelta(hours=4)
    world.until(END)
    assert not world.lines  # not in the half hour between the two either
    world.until(KICKOFF + timedelta(hours=14))
    assert world.said == [
        ("blue", "Chelsea down to 5th in the Premier League", "32 pts from 18 games (was 4th)"),
        ("red", "Liverpool up to 4th in the Premier League", "33 pts from 18 games (was 5th)"),
    ]


def test_matches_at_the_same_time_wait_for_the_last_one(world):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    late = world.data.play(SPURS, FULHAM, KICKOFF + timedelta(minutes=45), goals=[(90, "h")])
    world.until(late.kickoff + 113 * MINUTE)
    assert not world.lines
    world.until(KICKOFF + timedelta(hours=5))
    assert [(who, body) for who, _, body in world.said] == [("blue", "31 pts from 17 games (was 4th)"), ("red", "33 pts from 18 games (was 5th)")]
    assert "Chelsea down to 6th" in world.said[0][1]


def test_one_line_for_each_of_two_evenings(world):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.data.play(CHELSEA, FULHAM, KICKOFF + timedelta(days=1), goals=[(5, "h")])
    world.until(KICKOFF + timedelta(days=1, hours=5))
    assert [body for _, who, _, body in world.lines if who == "blue"] == ["31 pts from 17 games (was 4th)", "34 pts from 18 games (was 5th)"]


# -- a match that hangs ----------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("status, hours", [("IN_PLAY", 4), ("SUSPENDED", 4), ("TIMED", 4), ("POSTPONED", 2), ("CANCELLED", 2)])
def test_a_match_that_hangs_doesnt_block_the_league(world, status, hours):
    world.data.play(SPURS, FULHAM, status=status, lasts=None)
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + timedelta(hours=14))
    [when] = {when for when, who, *_ in world.lines if who == "red"}
    assert ("red", "Liverpool up to 4th in the Premier League", "33 pts from 18 games (was 5th)") in world.said and len(world.lines) == 2
    assert END < when <= KICKOFF + timedelta(hours=hours, minutes=45)
    # The next evening is as always, whatever this one says by then.
    world.data.play(CHELSEA, LEEDS, KICKOFF + timedelta(days=1), goals=[(5, "h")])
    world.until(KICKOFF + timedelta(days=1, hours=6))
    assert [body for _, who, _, body in world.lines if who == "blue"][1:] == ["34 pts from 18 games (was 5th)"]


def test_a_match_that_ends_a_day_later_still_counts(world):
    world.data.play(SPURS, FULHAM, goals=[(1490, "h")], lasts=1500)
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + timedelta(hours=28))
    assert [(who, body) for _, who, _, body in world.lines][2:] == [("blue", "31 pts from 17 games (was 5th)")]
    assert world.lines[2][2] == "Chelsea down to 6th in the Premier League"


# -- restarts, the deployment, two servers -----------------------------------------------------------------------------------
@pytest.mark.parametrize("minutes", [[1], [40], [40, 41, 90], [113], [115], [120, 125], [150]])
def test_restarts_during_and_after_a_match(world, minutes):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    for minute in minutes:
        world.until(KICKOFF + minute * MINUTE)
        world.server = world.start()  # it loads the table again at once
    world.until(KICKOFF + timedelta(hours=14))
    assert world.said == RIGHT


def test_asleep_during_the_match(world):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF - 10 * MINUTE)
    world.data.now, world.server = KICKOFF + timedelta(hours=9), world.start()
    world.look()
    assert world.said == RIGHT


@pytest.mark.parametrize("minute", [-30, 5, 40, 100, 115, 135, 300])
def test_the_first_run_after_the_deployment_only_takes_over_the_places(world, minute):
    """What was saved before is from any moment: here everybody was somewhere else."""
    world.db.tables["notifier_state"] = [{"key": "standings:PL", "value": {str(team): 9 for team in NAMES}}]
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.data.now = KICKOFF + minute * MINUTE
    world.until(KICKOFF + timedelta(hours=14))
    assert world.said == (RIGHT if minute < 0 else [])  # known before the kick-off, or not
    world.data.play(CHELSEA, FULHAM, KICKOFF + timedelta(days=1), goals=[(5, "h")])
    world.until(KICKOFF + timedelta(days=1, hours=4))
    assert ("blue", "Chelsea up to 4th in the Premier League", "34 pts from 18 games (was 5th)") in world.said


def test_two_servers(world):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + timedelta(hours=14), world.server, world.start())
    assert world.said == RIGHT and len(world.rows) == 2


def test_two_servers_at_the_same_moment(world):
    """The second one has read the places before the first has saved the new ones."""
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(END + 5 * MINUTE)
    before = {**world.saved}
    world.until(END + 60 * MINUTE)
    assert world.said == RIGHT and world.saved["value"] != before["value"]
    world.saved.update(before)
    world.look(world.start())
    assert world.said == RIGHT and len(world.rows) == 2


def test_a_server_of_the_old_version_beside_it(world):
    """It writes only the places, from the middle of a match: they aren't compared with."""
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + 40 * MINUTE)
    world.saved["value"] = {str(r["team"]["id"]): r["position"] for r in world.data.table()}
    world.until(KICKOFF + timedelta(hours=14))
    assert world.said == []


# -- what can't be loaded, and the requests -----------------------------------------------------------------------------------
@pytest.mark.parametrize("down", ["matches", "competitions/PL/standings"])
def test_without_new_data_nothing_is_said_until_it_is_back(world, down):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + 40 * MINUTE)
    world.data.down = {down}  # only old copies from here on
    world.until(KICKOFF + timedelta(hours=3))
    assert world.said == []
    world.data.down = set()
    world.until(KICKOFF + timedelta(hours=5))
    assert world.said == RIGHT


def test_no_list_of_matches_at_all(world):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.data.now, world.data.down = KICKOFF + 40 * MINUTE, {"matches"}
    world.look()
    assert world.said == [] and world.server.issues == ["matches unavailable (provider unavailable)"]
    assert not [r for r in world.db.tables["notifier_state"] if r["key"].startswith("standings:")]


def test_the_table_is_asked_for_as_often_as_before(world):
    world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.until(KICKOFF + timedelta(hours=4))  # 6 hours
    assert world.data.asked.count("competitions/PL/standings") == 12  # the 30 minutes of the cache


# -- the check itself --------------------------------------------------------------------------------------------------------
def test_a_table_loaded_while_a_match_kicks_off(world):
    game = world.data.play(LIVERPOOL, LEEDS)
    matches = [normalize_match(m) for m in world.data.matches()]
    now = game.kickoff - MINUTE
    assert settled(matches, now, now, now) == (True, None)
    assert settled(matches, now, game.kickoff + MINUTE, now) == (False, None)  # the run began before the kick-off


# -- the weekly email ----------------------------------------------------------------------------------------------------------
def place(world):
    """Liverpool's in an email made now, with nothing in memory."""
    reader = {"user_id": "red", "frequency": "weekly", "time_zone": "UTC", "monday": "2027-01-04", "club_id": LIVERPOOL, "league": "Premier League"}
    svc = FootballService(ApiCache(), SimpleNamespace(name="football_data", get=world.data.get), None)
    competitions = weekly_facts.Competitions(svc)
    competitions.hurry = True
    world.monkeypatch.setattr(weekly_facts, "datetime", type("Now", (datetime,), {"now": classmethod(lambda cls, tz=None: world.data.now)}))
    world.monkeypatch.setattr(weekly_facts.weekly_choices, "last_of_club", lambda *_: None)
    facts = asyncio.run(weekly_facts.collect(competitions, reader, world.data.now))
    return facts.table and (facts.table.place, facts.table.points)


@pytest.mark.parametrize("notifier", [True, False])
def test_the_weekly_email_has_no_place_from_the_middle_of_a_match(world, notifier):
    game = world.data.play(LIVERPOOL, LEEDS, goals=FIVE_TWO)
    world.data.play(LIVERPOOL, SPURS, KICKOFF + timedelta(days=7))
    shown = {}
    for minutes in (-30, 1, 40, 114, 135, 239, 245):
        world.data.now = game.kickoff + minutes * MINUTE
        if notifier:
            world.look()
        shown[minutes] = place(world)
    known = (4, 33) if notifier else None  # without the notifier's note only 4 hours after the last kick-off
    assert shown == {-30: (5, 30), 1: None, 40: None, 114: None, 135: known, 239: known, 245: (4, 33)}
