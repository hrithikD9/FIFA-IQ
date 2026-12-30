"""Fan vs AI prediction league: picks, locking, scoring, grading, leaderboard."""

import asyncio
from collections import defaultdict, deque
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.ml.club_elo import ClubElo, ClubMatch
from app.routers import admin as admin_router
from app.routers import league as league_router
from app.services import league
from app.services import notifier as notifier_module
from app.services import profiles as profiles_module
from app.services.notifier import Notifier
from app.services.providers import ProviderError, ProviderNotFound
from tests.fake_supabase import FakeSupabase

NOW = datetime.now(timezone.utc)
LALIGA = {"code": "PD", "name": "Primera Division", "is_international": False}
EREDIVISIE = {"code": "DED", "name": "Eredivisie", "is_international": False}
BARCA = {"id": 81, "name": "FC Barcelona", "short_name": "Barça"}
SEVILLA = {"id": 559, "name": "Sevilla FC", "short_name": "Sevilla"}


def fixture(mid, when, status="scheduled", competition=LALIGA, score=None):
    return {
        "id": mid, "status": status, "utc_date": when.isoformat(), "competition": competition,
        "is_international": competition.get("is_international", False), "home_team": BARCA, "away_team": SEVILLA,
        "score": {"home": None, "away": None, "winner": None, **(score or {})},
    }  # fmt: skip


OPEN = fixture(1, NOW + timedelta(days=2))
KICKED_OFF = fixture(2, NOW - timedelta(minutes=5))  # provider still says scheduled
LIVE = fixture(3, NOW - timedelta(minutes=30), status="live")
OTHER_LEAGUE = fixture(4, NOW + timedelta(days=1), competition=EREDIVISIE)


class FakeService:
    def __init__(self, matches):
        self.by_id = {m["id"]: m for m in matches}

    async def matches(self, date_from, date_to, competitions, status):
        wanted = [m for m in self.by_id.values() if m["status"] == "scheduled" and m["competition"]["code"] in competitions]
        return {"matches": wanted, "meta": {}}

    async def match(self, match_id):
        if match_id not in self.by_id:
            raise ProviderNotFound()
        return self.by_id[match_id]

    async def season_matches(self, code, season):
        return []

    async def competition_matches(self, code, remember=True):
        return []

    async def saved_teams(self, codes):
        return {"FC Barcelona": {**BARCA, "tla": "FCB", "crest": "https://c/81.png"}}


USERS = [
    {"id": "u1", "email": "ana@x.io", "user_metadata": {"full_name": "Ana"}, "app_metadata": {}},
    {"id": "u2-abcdef", "email": "secret@x.io", "user_metadata": {}, "app_metadata": {}},
]


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    fake.auth = SimpleNamespace(admin=SimpleNamespace(list_users=lambda page, per_page: USERS if page == 1 else []))
    for module in (league, admin_router, notifier_module, profiles_module):
        monkeypatch.setattr(module, "supabase", fake)
    history = [ClubMatch(date(2025, 8, 1) + timedelta(days=i), 81, 559, 2, 0) for i in range(30)]
    monkeypatch.setitem(league._club, "elo", ClubElo(history))
    monkeypatch.setitem(league._club, "built_at", NOW)
    monkeypatch.setitem(league._names, "at", float("-inf"))
    monkeypatch.setattr(league_router, "_recent_picks", defaultdict(deque))
    monkeypatch.setitem(league_router._late, "at", float("-inf"))
    monkeypatch.setattr(league_router, "_late_grading", asyncio.Lock())
    monkeypatch.setattr(league, "_no_result", {})
    svc = FakeService([OPEN, KICKED_OFF, LIVE, OTHER_LEAGUE])
    monkeypatch.setattr(league_router, "get_football_service", lambda: svc)
    yield fake
    app.dependency_overrides.clear()


def client(uid="u1"):
    app.dependency_overrides[get_current_user] = lambda: {"id": uid}
    return TestClient(app)


# -- scoring ---------------------------------------------------------------------------
FINISHED = fixture(9, NOW - timedelta(hours=3), status="finished", score={"home": 2, "away": 1, "winner": "home"})


@pytest.mark.parametrize(
    ("pick", "home", "away", "expected"),
    [("home", 2, 1, 3), ("home", 1, 0, 1), ("home", None, None, 1), ("draw", 1, 1, 0), ("away", None, None, 0)],
)
def test_points_for_exact_score_result_and_miss(pick, home, away, expected):
    assert league.points(pick, home, away, FINISHED) == expected


def test_no_points_before_the_final_whistle():
    assert league.points("home", 2, 1, OPEN) is None


def test_a_shootout_counts_as_a_draw():
    shootout = fixture(10, NOW, status="finished", score={"home": 1, "away": 1, "winner": "draw"})
    assert league.points("draw", 1, 1, shootout) == 3


def test_rounds_start_on_monday_and_seasons_in_august():
    wednesday = datetime(2026, 12, 9, 15, tzinfo=timezone.utc)
    assert league.round_start(wednesday) == datetime(2026, 12, 7, tzinfo=timezone.utc)
    assert league.season_start(wednesday) == datetime(2026, 8, 1, tzinfo=timezone.utc)
    assert league.season_start(datetime(2027, 3, 1, tzinfo=timezone.utc)) == datetime(2026, 8, 1, tzinfo=timezone.utc)


# -- fixtures and picks -------------------------------------------------------------------
def test_fixtures_list_open_matches_with_the_models_pick(db):
    body = client().get("/api/v1/league/fixtures").json()
    ids = [f["match"]["id"] for f in body["fixtures"]]
    assert ids == [1]  # the kicked-off match is never offered
    first = body["fixtures"][0]
    assert first["you"] is None
    model = first["model"]
    assert model["pick"] == "home" and model["score"]["home"] > model["score"]["away"]
    assert "club Elo" in model["explanation"] and model["model"] == league.CLUB_MODEL
    assert [r["external_match_id"] for r in db.tables["league_model_picks"]] == [1]  # league competitions only


def test_pick_is_saved_then_changed_before_kickoff(db):
    c = client()
    assert c.post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "draw"}).status_code == 200
    resp = c.post("/api/v1/league/picks", json={"external_match_id": 1, "home_goals": 2, "away_goals": 0})
    assert resp.json() == {"external_match_id": 1, "pick": "home", "score": {"home": 2, "away": 0}, "points": None}
    assert len(db.tables["league_picks"]) == 1
    assert client().get("/api/v1/league/fixtures").json()["fixtures"][0]["you"]["pick"] == "home"


def test_a_players_name_shows_without_opening_their_profile_first(db):
    c = client()
    db.tables["profiles"] = [{"id": "u2-abcdef", "show_on_leaderboard": False}]
    assert c.post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "home"}).status_code == 200
    assert client("u2-abcdef").post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "home"}).status_code == 200
    assert {r["id"]: r["show_on_leaderboard"] for r in db.tables["profiles"]} == {"u1": True, "u2-abcdef": False}  # a choice is kept
    names = sorted(e["name"] for e in client().get("/api/v1/league/leaderboard").json()["unranked"] if not e["is_model"])
    assert names == ["Ana", "Anonymous fan"]


def test_a_pick_is_saved_even_if_the_profile_row_is_not(db, monkeypatch):
    def fail(user):
        raise RuntimeError("Server disconnected")

    monkeypatch.setattr(profiles_module, "get_or_create", fail)
    assert client().post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "home"}).status_code == 200
    assert len(db.tables["league_picks"]) == 1


@pytest.mark.parametrize("match_id", [2, 3])
def test_picks_lock_at_kickoff(db, match_id):
    resp = client().post("/api/v1/league/picks", json={"external_match_id": match_id, "pick": "home"})
    assert resp.status_code == 409
    assert not db.tables.get("league_picks")


def test_database_lock_is_reported_as_locked(db, monkeypatch):
    def refuse(*args):
        raise league.PickLocked()

    monkeypatch.setattr(league, "save_pick", refuse)
    assert client().post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "home"}).status_code == 409


@pytest.mark.parametrize(
    "body",
    [
        {"external_match_id": 1, "pick": "away", "home_goals": 2, "away_goals": 0},  # score contradicts pick
        {"external_match_id": 1, "home_goals": 2},  # half a score
        {"external_match_id": 1},  # nothing picked
        {"external_match_id": 4, "pick": "home"},  # not a league competition
    ],
)
def test_invalid_picks_are_rejected(db, body):
    assert client().post("/api/v1/league/picks", json=body).status_code == 422


def test_pick_saves_are_rate_limited_per_user(db):
    c = client()
    for _ in range(league_router.PICKS_PER_MINUTE):
        assert c.post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "home"}).status_code == 200
    assert c.post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "home"}).status_code == 429
    assert client("u2-abcdef").post("/api/v1/league/picks", json={"external_match_id": 1, "pick": "home"}).status_code == 200


def test_database_errors_show_a_friendly_message_and_log_the_cause(db, caplog):
    db.fail = "relation public.league_picks does not exist"
    for path in ("/api/v1/league/leaderboard", "/api/v1/league/me"):
        resp = client().get(path)
        assert resp.status_code == 503
        assert resp.json()["detail"] == "The prediction league isn't available right now. Please try again in a moment."
    assert "relation public.league_picks does not exist" in caplog.text  # the cause stays in the server log


def test_me_still_shows_last_round_when_head_to_head_fails(db, caplog):
    db.functions.pop("league_head_to_head")  # e.g. supabase_league_fairness.sql not applied to this project
    last_round = league.round_start(NOW) - timedelta(days=3)
    db.tables["league_model_picks"] = [model_row(5, "home", 1, 0, when=last_round)]
    resp = client().get("/api/v1/league/me")
    assert resp.status_code == 200
    assert resp.json()["head_to_head"] is None
    assert [m["external_match_id"] for m in resp.json()["last_round"]["matches"]] == [5]
    assert "League head-to-head failed" in caplog.text and "league_head_to_head" in caplog.text


def test_late_grading_failure_does_not_break_the_standings(db, monkeypatch, caplog):
    async def broken(svc, now):
        raise RuntimeError("notifications insert failed")

    monkeypatch.setattr(league, "grade_late", broken)
    assert client().get("/api/v1/league/leaderboard").status_code == 200
    assert client().get("/api/v1/league/me").status_code == 200
    assert "League late grading failed" in caplog.text


def test_me_has_an_empty_last_round_before_any_round_has_finished(db):
    db.tables["league_model_picks"] = [model_row(8, "draw", 1, 1, when=NOW + timedelta(days=1))]  # this round only
    body = client().get("/api/v1/league/me").json()
    assert body["last_round"]["matches"] == []
    assert body["head_to_head"] == {"matches": 0, "you": 0, "model": 0}


# -- grading -------------------------------------------------------------------------------------
def pick_row(pid, uid, mid, pick, home=None, away=None, when=None, points=None):
    return {"id": pid, "user_id": uid, "external_match_id": mid, "kickoff": (when or NOW).isoformat(),
            "competition_code": "PD", "home_team": "FC Barcelona", "away_team": "Sevilla FC", "pick": pick,
            "home_goals": home, "away_goals": away, "points": points, "graded_at": None if points is None else NOW.isoformat(),
            "result_home": None, "result_away": None}  # fmt: skip


def model_row(mid, pick, home, away, when=None, points=None):
    return {"external_match_id": mid, "kickoff": (when or NOW).isoformat(), "home_team": "FC Barcelona",
            "away_team": "Sevilla FC", "model": league.CLUB_MODEL, "pick": pick, "home_goals": home, "away_goals": away,
            "win_prob_home": 0.6, "draw_prob": 0.25, "win_prob_away": 0.15, "explanation": "x", "points": points,
            "graded_at": None if points is None else NOW.isoformat(), "result_home": None, "result_away": None}  # fmt: skip


class NotifierService(FakeService):
    async def matches(self, date_from, date_to, competitions, status):
        return {"matches": list(self.by_id.values()), "meta": {}}

    async def standings(self, code):
        raise ProviderNotFound()

    async def scorers(self, code, limit):
        raise ProviderNotFound()


def test_notifier_grades_picks_and_tells_the_user(db, monkeypatch):
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: ""))
    monkeypatch.setattr(notifier_module, "refresh_model_data", lambda text, extras: (None, []))
    db.tables["league_picks"] = [pick_row(1, "u1", 9, "home", 2, 1), pick_row(2, "u2-abcdef", 9, "away")]
    db.tables["league_model_picks"] = [model_row(9, "home", 1, 0)]
    notifier = Notifier(NotifierService([FINISHED]), spacing_seconds=0)

    asyncio.run(notifier.run_once(NOW))
    assert [(r["user_id"], r["points"], r["result_home"]) for r in db.tables["league_picks"]] == [("u1", 3, 2), ("u2-abcdef", 0, 2)]
    assert db.tables["league_model_picks"][0]["points"] == 1
    notes = {n["user_id"]: n for n in db.tables["notifications"] if n["dedupe_key"].startswith("league:")}
    assert notes["u1"]["title"] == "Your pick was graded: FC Barcelona 2–1 Sevilla FC"
    assert "Exact score" in notes["u1"]["body"] and notes["u1"]["link"] == "/league"

    asyncio.run(notifier.run_once(NOW))  # graded once, told once
    assert sum(1 for n in db.tables["notifications"] if n["dedupe_key"].startswith("league:")) == 2


# -- "Your pick was graded" isn't lost --------------------------------------------------------------
@pytest.fixture
def notifier(db, monkeypatch):
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: ""))
    monkeypatch.setattr(notifier_module, "refresh_model_data", lambda text, extras: (None, []))
    monkeypatch.setitem(league._club, "built_at", NOW + timedelta(days=365))
    db.tables["league_picks"] = [pick_row(1, "u1", 9, "home", 2, 1), pick_row(2, "u2-abcdef", 9, "away")]
    return Notifier(NotifierService([FINISHED]), spacing_seconds=0)


def told(db):
    return sorted(n["user_id"] for n in db.tables.get("notifications", []) if n["dedupe_key"].startswith("league:"))


def breaks(monkeypatch):
    """Saving notifications fails. Returns what makes it work again."""
    save = Notifier._insert

    def dropped(rows):
        raise RuntimeError("Server disconnected")

    monkeypatch.setattr(Notifier, "_insert", staticmethod(dropped))
    return lambda: monkeypatch.setattr(Notifier, "_insert", staticmethod(save))


def run_at(notifier, **later):
    return asyncio.run(notifier.run_once(NOW + timedelta(**later)))


def test_a_later_run_tells_people_if_saving_the_notification_failed(db, notifier, monkeypatch):
    repair = breaks(monkeypatch)
    for minutes in (0, 60):
        with pytest.raises(RuntimeError):
            run_at(notifier, minutes=minutes)
    assert all(r["graded_at"] for r in db.tables["league_picks"]) and told(db) == []
    repair()
    notifier.svc.by_id.clear()  # hours later: the match isn't in the list any more
    for hours in (20, 20.1, 21, 40):
        run_at(notifier, hours=hours)
        assert told(db) == ["u1", "u2-abcdef"]


def test_the_notifier_tells_people_if_the_league_page_could_not(db, notifier, monkeypatch):
    run_at(notifier, hours=-1)  # a normal run before it, so there is a time to count from
    db.tables["league_picks"] = [pick_row(3, "u1", 9, "home", 2, 1, when=NOW - timedelta(hours=3))]
    monkeypatch.setattr(league_router, "get_football_service", lambda: notifier.svc)
    repair = breaks(monkeypatch)
    db.tables["notifications"] = []
    assert client().get("/api/v1/league/leaderboard").status_code == 200
    assert db.tables["league_picks"][0]["points"] == 3 and told(db) == []
    repair()
    for minutes in (5, 10, 60):
        run_at(notifier, minutes=minutes)
        assert told(db) == ["u1"]


def test_people_told_by_the_league_page_are_not_told_again(db, notifier, monkeypatch):
    db.tables["league_picks"] = [pick_row(3, "u1", 9, "home", 2, 1, when=NOW - timedelta(hours=3))]
    monkeypatch.setattr(league_router, "get_football_service", lambda: notifier.svc)
    client().get("/api/v1/league/leaderboard")
    assert told(db) == ["u1"]
    db.tables["notifications"][0]["dismissed_at"] = NOW.isoformat()  # and deleted by them
    run_at(notifier, minutes=1)
    assert told(db) == ["u1"] and db.tables["notifications"][0]["dismissed_at"]


def test_people_are_told_if_grading_stopped_halfway(db, notifier, monkeypatch):
    real, calls = FakeSupabase.table, []

    def table(self, name):
        query = real(self, name)
        if name == "league_picks":
            update = query.update

            def once(values):
                calls.append(values)
                if len(calls) == 2:
                    raise RuntimeError("Server disconnected")
                return update(values)

            query.update = once
        return query

    monkeypatch.setattr(FakeSupabase, "table", table)
    run_at(notifier)
    assert [bool(r["graded_at"]) for r in db.tables["league_picks"]] == [True, False]
    run_at(notifier, minutes=5)
    assert told(db) == ["u1", "u2-abcdef"]


@pytest.mark.parametrize("graded, next_run", [
    (timedelta(minutes=-2), timedelta(minutes=5)),  # the page began before the last run, and saved after it
    (timedelta(days=1), timedelta(days=3)),  # the notifier was off for days
])  # fmt: skip
def test_picks_graded_around_or_long_before_a_run_are_told(db, notifier, graded, next_run):
    run_at(notifier)
    db.tables["notifications"], notifier.svc.by_id = [], {}
    late = {"points": 0, "result_home": 1, "result_away": 1, "graded_at": (NOW + graded).isoformat()}
    db.tables["league_picks"] = [{**pick_row(3, "u1", 9, "home"), **late}]
    asyncio.run(notifier.run_once(NOW + next_run))
    assert told(db) == ["u1"]


def test_old_gradings_are_not_told_again_after_their_notifications_were_cleaned_up(db, notifier):
    run_at(notifier)
    assert told(db) == ["u1", "u2-abcdef"]
    db.tables["notifications"] = []  # the clean-up after 60 days
    notifier.svc.by_id.clear()
    run_at(notifier, days=61)
    assert told(db) == []


def test_the_first_run_looks_back_one_day(db, notifier):
    notifier.svc.by_id.clear()
    for row, hours in zip(db.tables["league_picks"], (30, 20)):
        row |= {"points": 0, "result_home": 1, "result_away": 1, "graded_at": (NOW - timedelta(hours=hours)).isoformat()}
    run_at(notifier)
    assert told(db) == ["u2-abcdef"]


def test_notifier_records_the_models_pick_before_kickoff(db, monkeypatch):
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: ""))
    monkeypatch.setattr(notifier_module, "refresh_model_data", lambda text, extras: (None, []))
    asyncio.run(Notifier(NotifierService([OPEN, KICKED_OFF]), spacing_seconds=0).run_once(NOW))
    assert [r["external_match_id"] for r in db.tables["league_model_picks"]] == [1]


# -- standings -------------------------------------------------------------------------------------
def graded_picks(uid, points, start_id, when):
    return [pick_row(start_id + i, uid, 100 + i, "home", when=when, points=p) for i, p in enumerate(points)]


def test_leaderboard_ranks_by_points_per_pick_after_ten_graded_picks(db):
    old = NOW - timedelta(days=20)
    db.tables["league_picks"] = (
        graded_picks("u1", [1] * 10, 1, old)  # Ana: 10 points from 10 picks = 1.0
        + graded_picks("u2-abcdef", [3, 0], 50, old)  # 1.5 per pick, but only 2 graded: not ranked yet
    )
    db.tables["league_model_picks"] = [model_row(200 + i, "home", 1, 0, when=old, points=1 if i % 2 else 0) for i in range(30)]
    db.tables["profiles"] = [{"id": u["id"], "show_on_leaderboard": True} for u in USERS]
    board = client().get("/api/v1/league/leaderboard").json()
    assert [(e["name"], e["points_per_pick"], e["points"], e["picks"], e["rank"]) for e in board["ranked"]] == [
        ("Ana", 1.0, 10, 10, 1),
        ("FIFA-IQ model", 0.5, 15, 30, 2),  # more total points, fewer per pick
    ]
    assert [(e["name"], e["graded"]) for e in board["unranked"]] == [("Fan u2-a", 2)]
    assert board["min_graded"] == 10
    assert board["ranked"][0]["is_you"] and board["ranked"][1]["is_model"]
    assert "secret@x.io" not in str(board)


def test_me_compares_you_with_the_model_only_on_your_matches(db):
    old = NOW - timedelta(days=20)
    db.tables["league_picks"] = [pick_row(1, "u1", 5, "home", when=old, points=3), pick_row(2, "u1", 6, "draw", when=old, points=0)]
    db.tables["league_model_picks"] = [model_row(5, "home", 1, 0, when=old, points=1), model_row(6, "home", 1, 0, when=old, points=1),
                                       model_row(7, "home", 1, 0, when=old, points=3)]  # fmt: skip
    body = client().get("/api/v1/league/me").json()
    assert body["head_to_head"] == {"matches": 2, "you": 3, "model": 2}


def test_late_grading_scores_finished_matches_when_standings_are_requested(db, monkeypatch):
    finished = fixture(9, NOW - timedelta(hours=3), status="finished", score={"home": 2, "away": 1, "winner": "home"})
    svc = FakeService([finished])
    monkeypatch.setattr(league_router, "get_football_service", lambda: svc)
    db.tables["league_picks"] = [pick_row(1, "u1", 9, "home", 2, 1, when=NOW - timedelta(hours=3))]
    db.tables["league_model_picks"] = [model_row(9, "away", 0, 1, when=NOW - timedelta(hours=3))]
    board = client().get("/api/v1/league/leaderboard").json()
    you = next(e for e in board["ranked"] + board["unranked"] if e["is_you"])
    assert you["points"] == 3 and db.tables["league_model_picks"][0]["points"] == 0
    note = next(n for n in db.tables["notifications"] if n["dedupe_key"] == "league:1")
    assert note["title"] == "Your pick was graded: FC Barcelona 2–1 Sevilla FC"


def test_late_grading_skips_matches_that_have_not_finished(db, monkeypatch):
    svc = FakeService([fixture(9, NOW - timedelta(hours=3), status="live")])
    monkeypatch.setattr(league_router, "get_football_service", lambda: svc)
    db.tables["league_picks"] = [pick_row(1, "u1", 9, "home", when=NOW - timedelta(hours=3))]
    client().get("/api/v1/league/me")
    assert db.tables["league_picks"][0]["points"] is None


def ungraded(db, monkeypatch, *matches, picks=1):
    """These matches, each with `picks` ungraded picks. Returns the service, which notes the matches it is asked for."""

    class Service(FakeService):
        asked: list[int] = []

        async def match(self, match_id):
            self.asked.append(match_id)
            return await super().match(match_id)

    svc = Service(matches)
    svc.asked = []
    monkeypatch.setattr(league_router, "get_football_service", lambda: svc)
    db.tables["league_picks"] = [pick_row(100 * m["id"] + i, f"p{i}", m["id"], "home", when=league.kickoff(m)) for m in matches for i in range(picks)]
    return svc


def is_graded(db):
    return sorted({r["external_match_id"] for r in db.tables["league_picks"] if r["graded_at"]})


def days_ago(match_id, days, status="finished", **changes):
    score = {"home": 2, "away": 1, "winner": "home"} if status == "finished" else {}
    return {**fixture(match_id, NOW - timedelta(days=days), status=status, score=score), **changes}


def test_a_postponed_match_with_many_picks_does_not_block_an_older_one(db, monkeypatch):
    ungraded(db, monkeypatch, days_ago(9, 3), days_ago(20, 1, "postponed"), picks=10)
    client().get("/api/v1/league/leaderboard")
    assert is_graded(db) == [9]
    assert all(r["points"] == 1 for r in db.tables["league_picks"] if r["external_match_id"] == 9)


@pytest.mark.parametrize("status", ["postponed", "cancelled", "suspended"])
def test_many_matches_without_a_result_do_not_block_an_older_one(db, monkeypatch, status):
    stuck = [days_ago(20 + i, 1, status) for i in range(league.LATE_GRADE_LIMIT)]
    svc = ungraded(db, monkeypatch, days_ago(9, 3), *stuck)
    assert asyncio.run(league.grade_late(svc, NOW)) == [] and len(svc.asked) == league.LATE_GRADE_LIMIT
    svc.asked.clear()
    asyncio.run(league.grade_late(svc, NOW + timedelta(minutes=1)))
    assert is_graded(db) == [9] and svc.asked == [9]  # the others aren't asked for again


@pytest.mark.parametrize("change", [
    {"status": "scheduled", "utc_date": (NOW + timedelta(days=5)).isoformat()},  # moved to a new date
    {"status": "finished", "score": {"home": None, "away": None, "winner": None}},
    None,  # not known to the provider any more
])  # fmt: skip
def test_a_match_that_was_moved_or_has_no_score_is_left_for_a_while_and_then_graded(db, monkeypatch, change):
    svc = ungraded(db, monkeypatch, days_ago(20, 1))
    played = svc.by_id.pop(20)
    if change:
        svc.by_id[20] = {**played, **change}
    for minutes in (0, 5):
        asyncio.run(league.grade_late(svc, NOW + timedelta(minutes=minutes)))
    assert svc.asked == [20] and is_graded(db) == []
    svc.by_id[20] = played
    asyncio.run(league.grade_late(svc, NOW + league.NO_RESULT_RETRY))
    assert is_graded(db) == [20]


@pytest.mark.parametrize("status", ["live", "halftime", "scheduled"])  # scheduled: the free data is late
def test_a_match_that_may_finish_soon_is_asked_for_again(db, monkeypatch, status):
    svc = ungraded(db, monkeypatch, days_ago(20, 0.125, status))
    for _ in range(2):
        asyncio.run(league.grade_late(svc, NOW))
    assert svc.asked == [20, 20]


def test_an_outage_does_not_put_a_match_aside(db, monkeypatch):
    svc = ungraded(db, monkeypatch, days_ago(9, 1))
    match = svc.match

    async def down(match_id):
        raise ProviderError()

    monkeypatch.setattr(svc, "match", down)
    asyncio.run(league.grade_late(svc, NOW))
    monkeypatch.setattr(svc, "match", match)
    asyncio.run(league.grade_late(svc, NOW))
    assert is_graded(db) == [9]


def test_one_page_visit_grades_once_and_both_answers_have_the_result(db, monkeypatch):
    svc = ungraded(db, monkeypatch, days_ago(9, 1), days_ago(20, 1, "live"))
    user = {"id": "p0"}

    async def visit():  # the page asks for both at the same moment
        return await asyncio.gather(league_router.league_me(user), league_router.league_leaderboard(user))

    async def visits():
        _, board = await visit()  # it came second: the other one graded
        assert sorted(svc.asked) == [9, 20]
        assert board["unranked"][0]["points"] == 1
        await visit()  # a moment later
        assert sorted(svc.asked) == [9, 20]
        league_router._late["at"] -= league_router.LATE_GRADE_EVERY_SECONDS
        await visit()
        assert sorted(svc.asked) == [9, 20, 20]

    asyncio.run(visits())


def test_admin_refresh_builds_club_elo_and_records_model_picks(db, job_status_db, monkeypatch):
    monkeypatch.setitem(league._club, "elo", None)
    monkeypatch.setitem(league._club, "built_at", None)
    svc = SeasonService()
    svc.by_id = {OPEN["id"]: OPEN}
    monkeypatch.setattr(admin_router, "get_football_service", lambda: svc)
    monkeypatch.setattr(league, "REFRESH_SPACING_SECONDS", 0)
    app.dependency_overrides[get_current_user] = lambda: {"id": "a1", "app_metadata": {"role": "admin"}}
    resp = TestClient(app).post("/api/v1/admin/league/refresh")
    assert resp.status_code == 200, resp.text
    assert resp.json()["model_picks"] == 1
    assert league.get_club_elo() is not None
    assert [r["external_match_id"] for r in db.tables["league_model_picks"]] == [1]
    status = next(r["value"] for r in job_status_db.tables["notifier_state"] if r["key"] == "job:league_refresh")
    assert status["state"] == "ok" and status["detail"].endswith("model picks for 1 fixtures")
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1"}
    assert TestClient(app).post("/api/v1/admin/league/refresh").status_code == 403


def test_me_shows_last_round_with_both_picks_and_the_result(db):
    last_round = league.round_start(NOW) - timedelta(days=3)
    graded = {"result_home": 2, "result_away": 1}
    db.tables["league_picks"] = [{**pick_row(1, "u1", 5, "home", 2, 1, when=last_round, points=3), **graded},
                                 pick_row(2, "u2-abcdef", 5, "away", when=last_round, points=0)]  # fmt: skip
    db.tables["league_model_picks"] = [{**model_row(5, "home", 1, 0, when=last_round, points=1), **graded},
                                       model_row(8, "draw", 1, 1, when=NOW)]  # fmt: skip
    body = client().get("/api/v1/league/me").json()
    [match] = body["last_round"]["matches"]
    assert match["result"] == {"home": 2, "away": 1}
    assert match["home"]["short_name"] == "Barça" and match["home"]["crest"] == "https://c/81.png"
    assert match["away_team"] == "Sevilla FC" and match["away"] is None  # not in the saved data: its name is enough
    assert match["you"] == {"pick": "home", "score": {"home": 2, "away": 1}, "points": 3}
    assert match["model"] == {"pick": "home", "score": {"home": 1, "away": 0}, "points": 1}


# -- the model -----------------------------------------------------------------------------------
class SeasonService(FakeService):
    def __init__(self, fail=False):
        super().__init__([])
        self.fail, self.calls = fail, []

    async def season_matches(self, code, season):
        self.calls.append((code, season))
        if self.fail:
            raise ProviderNotFound()
        when = datetime(season, 9, 1, tzinfo=timezone.utc)
        return [fixture(season * 10 + i, when + timedelta(days=i), status="finished", score={"home": 3, "away": 0, "winner": "home"})
                for i in range(3)]  # fmt: skip


def test_club_elo_refresh_uses_three_past_seasons_and_the_current_one(monkeypatch):
    monkeypatch.setitem(league._club, "elo", None)
    monkeypatch.setitem(league._club, "built_at", None)
    svc = SeasonService()
    now = datetime(2026, 12, 7, tzinfo=timezone.utc)
    assert league.club_elo_due(now)
    asyncio.run(league.refresh_club_elo(svc, now))
    assert sorted({s for _, s in svc.calls}) == [2023, 2024, 2025]
    assert {c for c, _ in svc.calls} == set(league.CLUB_COMPETITIONS)
    assert league.get_club_elo().ratings[81] > league.get_club_elo().ratings[559]
    assert not league.club_elo_due(now + timedelta(hours=1))


def test_failed_club_elo_refresh_keeps_the_previous_ratings(monkeypatch):
    previous = ClubElo([])
    monkeypatch.setitem(league._club, "elo", previous)
    monkeypatch.setitem(league._club, "built_at", None)
    with pytest.raises(ProviderNotFound):
        asyncio.run(league.refresh_club_elo(SeasonService(fail=True), NOW))
    assert league.get_club_elo() is previous


def test_international_fixtures_use_the_deep_learning_model(monkeypatch):
    from app.ml.dl_predictor import load_dl_predictor
    from app.services import predictor as predictor_module

    monkeypatch.setattr(predictor_module, "_predictor", load_dl_predictor())  # tests default to the baseline
    wc = {"code": "WC", "name": "FIFA World Cup", "is_international": True}
    match = {**fixture(20, NOW + timedelta(days=3), competition=wc),
             "home_team": {"id": 760, "name": "Spain"}, "away_team": {"id": 773, "name": "France"}}  # fmt: skip
    row = league.model_pick(match)
    assert row["model"].startswith("dl-") and row["explanation"]
    assert abs(row["win_prob_home"] + row["draw_prob"] + row["win_prob_away"] - 1) < 1e-3
    assert league.model_pick({**match, "home_team": {"id": 1, "name": "Atlantis"}}) is None


def test_failed_admin_refresh_is_recorded(db, job_status_db, monkeypatch):
    monkeypatch.setitem(league._club, "built_at", None)
    monkeypatch.setattr(admin_router, "get_football_service", lambda: SeasonService(fail=True))
    monkeypatch.setattr(league, "REFRESH_SPACING_SECONDS", 0)
    app.dependency_overrides[get_current_user] = lambda: {"id": "a1", "app_metadata": {"role": "admin"}}
    assert TestClient(app).post("/api/v1/admin/league/refresh").status_code >= 400
    status = next(r["value"] for r in job_status_db.tables["notifier_state"] if r["key"] == "job:league_refresh")
    assert status["state"] == "failed" and status["detail"] == "Manual refresh failed (provider unavailable)"


def test_a_saved_model_pick_is_never_made_again_by_a_newer_model(db, monkeypatch):
    match = fixture(1, NOW + timedelta(days=1), competition={"code": "WC", "name": "World Cup"})
    old = {"external_match_id": 1, "model": "dl-1.0", "win_prob_home": 0.5, "draw_prob": 0.3, "win_prob_away": 0.2, "pick": "home"}
    db.tables["league_model_picks"] = [dict(old)]
    monkeypatch.setattr(league, "model_pick", lambda *a, **k: pytest.fail("a saved pick was made again"))
    assert league.ensure_model_picks([match], NOW)[1] == old
    assert db.tables["league_model_picks"] == [old]
