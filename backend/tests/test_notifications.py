import asyncio
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.routers import notifications as notifications_router
from app.services import league
from app.services import notifier as notifier_module
from app.services.notifier import (
    Notifier,
    fan_out,
    intl_result_events,
    match_events,
    national_team_names,
    prediction_events,
    run_status,
    scorer_events,
    standings_events,
)
from app.services.providers import ProviderRateLimited
from tests.fake_supabase import FakeSupabase

NOW = datetime(2026, 12, 3, 12, 0, tzinfo=timezone.utc)
BARCA = {"id": 81, "name": "FC Barcelona", "short_name": "Barça"}
MADRID = {"id": 86, "name": "Real Madrid CF", "short_name": "Real Madrid"}
LALIGA = {"name": "Primera Division", "code": "PD"}


def match(mid, status, home=BARCA, away=MADRID, **extra):
    score = {"home": None, "away": None, "winner": None, "penalties": None, "advanced": None}
    score.update(extra.pop("score", {}))
    return {"id": mid, "status": status, "utc_date": "2026-12-03T20:00:00Z", "competition": LALIGA,
            "is_international": False, "home_team": home, "away_team": away, "score": score, **extra}


# -- event builders -------------------------------------------------------------


def test_match_events_cover_each_status():
    events = match_events(
        [
            match(1, "scheduled"),
            match(2, "scheduled", utc_date="2026-12-05T20:00:00Z"),  # more than 24h away
            match(3, "live"),
            match(4, "finished", score={"home": 2, "away": 1, "winner": "home"}),
            match(5, "finished", score={"home": 1, "away": 1, "winner": "draw", "penalties": {"home": 4, "away": 3}, "advanced": "home"}),
            match(6, "postponed"),
            match(7, "scheduled", away={"id": None, "name": None}),  # opponent not known yet
        ],
        NOW,
    )
    by_key = {e.key: e for e in events}
    assert set(by_key) == {"upcoming:1", "live:3", "result:4", "result:5", "status:6:postponed"}
    assert by_key["upcoming:1"].data == {"kickoff": "2026-12-03T20:00:00Z"}
    assert by_key["live:3"].body == "La Liga · live now"
    assert by_key["result:4"].title == "FT: Barça 2–1 Real Madrid"
    assert by_key["result:4"].body == "La Liga · Barça win"
    assert by_key["result:5"].title.endswith("(4–3 pens)") and "Barça win on penalties" in by_key["result:5"].body
    assert by_key["result:4"].targets == [("club", 81), ("club", 86)]
    assert by_key["result:4"].link == "/results/4"


def test_international_matches_target_national_teams():
    [event] = match_events([match(9, "live", home={"id": 760, "name": "Spain"}, away={"id": 762, "name": "Argentina"}, is_international=True)], NOW)
    assert event.targets == [("national_team", 760), ("national_team", 762)]


def table(*rows):
    return {"tables": [{"type": "TOTAL", "rows": [
        {"position": pos, "team": {"id": tid, "name": name}, "played": played, "points": pts} for pos, tid, name, played, pts in rows
    ]}]}


def test_standings_first_run_only_records_then_reports_moves():
    events, state = standings_events("PD", table((1, 86, "Real Madrid CF", 15, 36), (2, 81, "FC Barcelona", 15, 34)), None)
    assert events == [] and state == {"86": 1, "81": 2}

    events, state = standings_events("PD", table((1, 81, "FC Barcelona", 16, 37), (2, 86, "Real Madrid CF", 16, 36)), state)
    titles = sorted(e.title for e in events)
    assert titles == ["FC Barcelona up to 1st in La Liga", "Real Madrid CF down to 2nd in La Liga"]
    barca = next(e for e in events if e.targets == [("club", 81)])
    assert barca.body == "37 pts from 16 games (was 2nd)" and barca.key == "pos:PD:81:16:1:37:2"


def scorer(pid, name, goals, assists):
    return {"player": {"id": pid, "name": name}, "goals": goals, "assists": assists}


def test_scorer_events_describe_new_goals_and_assists():
    _, state = scorer_events("PD", [scorer(1, "Raphinha", 8, 4), scorer(2, "Lamine Yamal", 5, 6)], None)
    events, _ = scorer_events(
        "PD",
        [scorer(1, "Raphinha", 10, 5), scorer(2, "Lamine Yamal", 5, 6), scorer(3, "New Entry", 7, 0)],
        state,
    )
    [event] = events  # unchanged and newly-listed players are skipped
    assert event.title == "Raphinha scored 2 and got an assist"
    assert event.body == "10 goals · 5 assists in La Liga this season"
    assert event.targets == [("player", 1)] and event.link == "/players/1"


IN_LEAGUE = [
    ("PL", "in the Premier League"), ("BL1", "in the Bundesliga"), ("CL", "in the Champions League"),
    ("PD", "in La Liga"), ("SA", "in Serie A"), ("FL1", "in Ligue 1"),
]


@pytest.mark.parametrize("code, words", IN_LEAGUE)
def test_places_and_scorers_name_the_league_as_in_a_sentence_and_keep_their_keys(code, words):
    [place], state = standings_events(code, table((1, 81, "Barça", 16, 37)), {"81": 2})
    assert place.title == f"Barça up to 1st {words}"
    assert place.key == f"pos:{code}:81:16:1:37:2" and state == {"81": 1}

    [goal], state = scorer_events(code, [scorer(1, "Raphinha", 10, 5)], {"1": [9, 5]})
    assert goal.body == f"10 goals · 5 assists {words} this season"
    assert goal.key == f"scorer:{code}:1:10:5" and state == {"1": [10, 5]}


def test_a_league_name_that_stands_alone_has_no_the():
    [event] = match_events([match(4, "finished", score={"home": 2, "away": 1, "winner": "home"}, competition={"name": "Premier League", "code": "PL"})], NOW)
    assert event.body == "Premier League · Barça win"


def test_prediction_events_grade_saved_predictions():
    finished = {4: match(4, "finished", score={"home": 2, "away": 1, "winner": "home"})}
    preds = [
        {"id": 10, "user_id": "u1", "external_match_id": 4, "win_prob_home": 0.55, "draw_prob": 0.25, "win_prob_away": 0.2},
        {"id": 11, "user_id": "u2", "external_match_id": 4, "win_prob_home": 0.2, "draw_prob": 0.3, "win_prob_away": 0.5},
        {"id": 12, "user_id": "u3", "external_match_id": 99, "win_prob_home": 0.4, "draw_prob": 0.3, "win_prob_away": 0.3},
    ]
    events = prediction_events(preds, finished)
    assert [e.user_ids for e in events] == [["u1"], ["u2"]]
    assert events[0].title == "Prediction graded: Barça 2–1 Real Madrid"
    assert events[0].body.startswith("Correct: you favoured Barça to win (55%).")
    assert events[1].body.startswith("Missed: you favoured Real Madrid to win (50%).")


CSV = """date,home_team,away_team,home_score,away_score,tournament,city,country,neutral
2026-11-10,Spain,Georgia,3,0,FIFA World Cup qualification,Madrid,Spain,FALSE
2026-11-29,Bosnia and Herzegovina,Spain,1,1,Friendly,Sarajevo,Bosnia and Herzegovina,FALSE
2026-12-01,Brazil,Japan,2,0,Friendly,Rio,Brazil,FALSE
2026-12-02,Spain,Argentina,1,2,UEFA Euro,Madrid,Spain,FALSE
2026-12-02,Spain,Peru,NA,NA,Friendly,Madrid,Spain,FALSE
"""


# As FootballService.national_teams() returns it.
DIRECTORY = {n.lower(): {"id": i, "name": n} for n, i in [("Spain", 760), ("Bosnia-Herzegovina", 1977), ("Japan", 766)]}


def test_intl_results_from_dataset():
    names = national_team_names([
        {"entity_type": "national_team", "entity_id": 760, "name": "Spain"},
        {"entity_type": "national_team", "entity_id": 1977, "name": "Bosnia-Herzegovina"},
        {"entity_type": "club", "entity_id": 766, "name": "A club with Japan's id"},
    ], DIRECTORY)
    assert names == {"spain": 760, "bosnia and herzegovina": 1977}
    [event] = intl_result_events(CSV, names, date(2026, 12, 2))  # old, unfollowed, Euro-covered and unplayed rows skipped
    assert event.title == "FT: Bosnia and Herzegovina 1–1 Spain"
    assert event.targets == [("national_team", 1977), ("national_team", 760)]
    assert event.body.startswith("Friendly · Draw")


def test_fan_out_respects_follows_prefs_and_dedupes():
    events = match_events([match(4, "finished", score={"home": 2, "away": 1, "winner": "home"})], NOW)
    follows = [
        {"user_id": "a", "entity_type": "club", "entity_id": 81, "crest": "barca.png"},
        {"user_id": "a", "entity_type": "club", "entity_id": 86, "crest": "madrid.png"},  # follows both: one row
        {"user_id": "b", "entity_type": "club", "entity_id": 86, "crest": "madrid.png"},
        {"user_id": "c", "entity_type": "club", "entity_id": 86, "crest": "madrid.png"},
        {"user_id": "d", "entity_type": "club", "entity_id": 57, "crest": "arsenal.png"},
    ]
    rows = fan_out(events, follows, {"c": {"result": False}})
    assert sorted((r["user_id"], r["image"]) for r in rows) == [("a", "barca.png"), ("b", "madrid.png")]
    assert rows[0]["dedupe_key"] == "result:4" and rows[0]["kind"] == "result"


# -- the notifier run ----------------------------------------------------------------


class FakeService:
    """`loaded`: when the matches and tables were, long after the last match unless a test says something else."""

    def __init__(self, matches, standings=None, scorers=None):
        self._matches, self._standings, self._scorers = matches, standings or {}, scorers or {}
        self.loaded = NOW + timedelta(days=1)

    async def matches(self, *_):
        return {"matches": self._matches, "meta": {"fetched_at": self.loaded.isoformat()}}

    async def standings(self, code):
        if code not in self._standings:
            raise ProviderRateLimited("busy")
        self.loaded += timedelta(minutes=30)
        return {**self._standings[code], "meta": {"fetched_at": self.loaded.isoformat()}}

    async def scorers(self, code, _limit):
        if code not in self._scorers:
            raise ProviderRateLimited("busy")
        return {"scorers": self._scorers[code]}

    async def national_teams(self):
        return DIRECTORY


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    monkeypatch.setattr(notifier_module, "supabase", fake)
    monkeypatch.setattr(notifications_router, "supabase", fake)
    # No network and no change to the real dataset; tests that care override these.
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: CSV))
    monkeypatch.setattr(notifier_module, "refresh_model_data", lambda text, extras: (None, []))
    monkeypatch.setattr(league, "supabase", fake)
    monkeypatch.setitem(league._club, "built_at", NOW)  # club Elo is covered in test_league.py
    return fake


def test_run_once_delivers_once_and_tracks_state(db, monkeypatch):
    db.tables["follows"] = [
        {"id": 1, "user_id": "fan", "entity_type": "club", "entity_id": 81, "name": "FC Barcelona", "crest": "barca.png"},
        {"id": 2, "user_id": "fan", "entity_type": "national_team", "entity_id": 760, "name": "Spain", "crest": "esp.svg"},
        {"id": 3, "user_id": "fan", "entity_type": "player", "entity_id": 1, "name": "Raphinha", "crest": None},
    ]
    db.tables["predictions"] = [
        {"id": 50, "user_id": "fan", "external_match_id": 4, "win_prob_home": 0.6, "draw_prob": 0.2, "win_prob_away": 0.2},
    ]
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: CSV + "2026-12-02,Spain,Peru,3,1,Friendly,Madrid,Spain,FALSE\n"))
    svc = FakeService(
        [match(4, "finished", score={"home": 2, "away": 1, "winner": "home"})],
        standings={"PD": table((1, 86, "Real Madrid CF", 15, 36), (2, 81, "FC Barcelona", 15, 34))},
        scorers={"PD": [scorer(1, "Raphinha", 8, 4)]},
    )
    notifier = Notifier(svc, spacing_seconds=0)

    first = asyncio.run(notifier.run_once(NOW))
    keys = sorted(n["dedupe_key"] for n in db.tables["notifications"])
    assert keys == ["graded:50", "intl:2026-12-02:spain:peru", "result:4"]
    assert first["rows"] == 3

    # Next run: Barcelona go top and Raphinha scores; nothing is delivered twice.
    svc._standings["PD"] = table((1, 81, "FC Barcelona", 16, 37), (2, 86, "Real Madrid CF", 16, 36))
    svc._scorers["PD"] = [scorer(1, "Raphinha", 9, 4)]
    asyncio.run(notifier.run_once(NOW))
    titles = [n["title"] for n in db.tables["notifications"]]
    assert len(titles) == len(set(n["dedupe_key"] for n in db.tables["notifications"])) == 5
    assert "FC Barcelona up to 1st in La Liga" in titles and "Raphinha scored" in titles


@pytest.mark.parametrize("bad", [[1], "x", 5, True, None])
def test_one_users_broken_settings_do_not_stop_everyone(db, bad):
    db.tables["follows"] = [
        {"id": i, "user_id": u, "entity_type": "club", "entity_id": 81, "name": "FC Barcelona", "crest": None}
        for i, u in enumerate(["broken", "quiet", "fan"], 1)
    ]
    db.tables["notification_prefs"] = [{"user_id": "broken", "prefs": bad}, {"user_id": "quiet", "prefs": {"result": False}}]
    svc = FakeService([match(4, "finished", score={"home": 2, "away": 1, "winner": "home"})])
    asyncio.run(Notifier(svc, spacing_seconds=0).run_once(NOW))
    assert sorted(n["user_id"] for n in db.tables["notifications"]) == ["broken", "fan"]  # unreadable settings: all on


def test_a_made_up_follow_cannot_take_over_a_national_team(db, monkeypatch):
    db.tables["follows"] = [
        {"id": 1, "user_id": "fan", "entity_type": "national_team", "entity_id": 760, "name": "Spain", "crest": None},
        {"id": 2, "user_id": "prankster", "entity_type": "national_team", "entity_id": 999, "name": "Spain", "crest": None},
        {"id": 3, "user_id": "japan-fan", "entity_type": "national_team", "entity_id": 766, "name": "Spain", "crest": None},
    ]
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: CSV + "2026-12-02,Spain,Peru,3,1,Friendly,Madrid,Spain,FALSE\n"))
    asyncio.run(Notifier(FakeService([]), spacing_seconds=0).run_once(NOW))
    sent = {(n["user_id"], n["dedupe_key"]) for n in db.tables["notifications"]}
    assert ("fan", "intl:2026-12-02:spain:peru") in sent
    assert not [u for u, _ in sent if u == "prankster"]
    assert {k for u, k in sent if u == "japan-fan"} == {"intl:2026-12-01:brazil:japan"}


def test_national_teams_unavailable_is_reported_and_sent_the_next_day(db, monkeypatch):
    class NoDirectory(FakeService):
        async def national_teams(self):
            return {}

    db.tables["follows"] = [{"id": 1, "user_id": "fan", "entity_type": "national_team", "entity_id": 766, "name": "Japan", "crest": None}]
    notifier = Notifier(NoDirectory([]), spacing_seconds=0)
    asyncio.run(notifier.run_once(NOW))
    assert notifier.issues == ["international results not sent (national teams unavailable)"]
    assert not db.tables.get("notifications")
    monkeypatch.setitem(league._club, "built_at", NOW + timedelta(hours=21))
    asyncio.run(Notifier(FakeService([]), spacing_seconds=0).run_once(NOW + timedelta(hours=21)))
    assert [n["dedupe_key"] for n in db.tables["notifications"]] == ["intl:2026-12-01:brazil:japan"]


def test_changes_are_sent_by_the_next_run_if_saving_them_fails(db, monkeypatch):
    db.tables["follows"] = [
        {"id": 1, "user_id": "fan", "entity_type": "club", "entity_id": 81, "name": "FC Barcelona", "crest": None},
        {"id": 2, "user_id": "fan", "entity_type": "player", "entity_id": 1, "name": "Raphinha", "crest": None},
        {"id": 3, "user_id": "fan", "entity_type": "national_team", "entity_id": 766, "name": "Japan", "crest": None},
    ]
    svc = FakeService(
        [], standings={"PD": table((1, 86, "Real Madrid CF", 15, 36), (2, 81, "FC Barcelona", 15, 34))},
        scorers={"PD": [scorer(1, "Raphinha", 8, 4)]},
    )
    notifier = Notifier(svc, spacing_seconds=0)
    asyncio.run(notifier.run_once(NOW - timedelta(days=5)))  # records positions and tallies; no recent results yet
    db.tables["notifications"] = []
    svc._standings["PD"] = table((1, 81, "FC Barcelona", 16, 37), (2, 86, "Real Madrid CF", 16, 36))
    svc._scorers["PD"] = [scorer(1, "Raphinha", 9, 4)]

    save = Notifier._insert

    def dropped(rows):
        raise httpx.RemoteProtocolError("Server disconnected")

    monkeypatch.setattr(Notifier, "_insert", staticmethod(dropped))
    with pytest.raises(httpx.RemoteProtocolError):
        asyncio.run(notifier.run_once(NOW))
    monkeypatch.setattr(Notifier, "_insert", staticmethod(save))
    asyncio.run(notifier.run_once(NOW))
    asyncio.run(notifier.run_once(NOW))  # and only once
    assert sorted(n["dedupe_key"] for n in db.tables["notifications"]) == [
        "intl:2026-12-01:brazil:japan", "pos:PD:81:16:1:37:2", "scorer:PD:1:9:4",
    ]  # fmt: skip


def test_run_once_skips_daily_download_until_due(db, monkeypatch):
    db.tables["follows"] = [{"id": 1, "user_id": "fan", "entity_type": "national_team", "entity_id": 760, "name": "Spain", "crest": None}]
    calls = []
    monkeypatch.setattr(Notifier, "_download_intl", staticmethod(lambda: calls.append(1) or CSV))
    notifier = Notifier(FakeService([]), spacing_seconds=0)
    asyncio.run(notifier.run_once(NOW))
    asyncio.run(notifier.run_once(NOW.replace(hour=18)))
    assert len(calls) == 1


def test_daily_step_refreshes_model_data_without_national_team_follows(db, monkeypatch):
    from app.routers.history import world_cup_summary
    from app.services.on_this_day import _matches_by_day

    world_cup_summary(), _matches_by_day()  # filled from the old dataset
    received = []
    monkeypatch.setattr(notifier_module, "refresh_model_data", lambda text, extras: received.append(text) or ("2026-12-02", []))
    asyncio.run(Notifier(FakeService([]), spacing_seconds=0).run_once(NOW))
    assert received == [CSV]
    assert world_cup_summary.cache_info().currsize == 0 and _matches_by_day.cache_info().currsize == 0


def test_rejected_dataset_does_not_stop_the_daily_step(db, monkeypatch):
    def reject(text, extras):
        raise ValueError("unexpected results dataset")

    monkeypatch.setattr(notifier_module, "refresh_model_data", reject)
    notifier = Notifier(FakeService([]), spacing_seconds=0)
    asyncio.run(notifier.run_once(NOW))
    assert "daily" in [r["key"] for r in db.tables["notifier_state"]]
    assert notifier.issues == ["the model's data not updated (results.csv refused)"]


def test_the_other_files_of_the_model_come_from_the_same_folder(db, monkeypatch):
    asked, given = [], {}

    def download(url):
        asked.append(url)
        if url.endswith("shootouts.csv"):
            raise OSError("no answer")
        return "the goals"

    def refresh(text, extras):
        given.update(extras)
        return "2026-12-02", ["goalscorers.csv"]

    monkeypatch.setattr(notifier_module, "_download", download)
    monkeypatch.setattr(notifier_module, "model_data_files", lambda: ("goalscorers.csv", "shootouts.csv"))
    monkeypatch.setattr(notifier_module, "refresh_model_data", refresh)
    notifier = Notifier(FakeService([]), spacing_seconds=0)
    asyncio.run(notifier.run_once(NOW))
    folder = notifier_module.INTL_URL.removesuffix("results.csv")
    assert asked == [f"{folder}goalscorers.csv", f"{folder}shootouts.csv"]
    assert given == {"goalscorers.csv": "the goals"}  # one that can't be downloaded doesn't stop the rest
    problems = ["shootouts.csv not updated (download failed)", "goalscorers.csv not updated (refused)"]
    assert notifier.issues == problems
    assert notifier_module.run_status({"events": 0, "rows": 0}, notifier.issues) == ("degraded", f"2 step(s) skipped: {'; '.join(problems)}")

    # The job line keeps it until the next daily download, and a good one clears it.
    asyncio.run(notifier.run_once(NOW.replace(hour=18)))
    assert notifier.issues == problems and len(asked) == 2
    monkeypatch.setattr(notifier_module, "_download", lambda url: "good")
    monkeypatch.setattr(notifier_module, "refresh_model_data", lambda text, extras: ("2026-12-02", []))
    db.tables["notifier_state"] = [r for r in db.tables["notifier_state"] if r["key"] != "daily"]  # due again
    asyncio.run(notifier.run_once(NOW))
    assert notifier.issues == []


def test_daily_step_clears_old_api_logs_and_long_expired_cache(db):
    old, recent = "2026-11-02T00:00:00+00:00", "2026-11-04T00:00:00+00:00"  # 30 days before NOW is 2026-11-03
    db.tables["api_request_logs"] = [{"id": 1, "created_at": old}, {"id": 2, "created_at": recent}]
    db.tables["api_cache"] = [{"cache_key": "a", "expires_at": old}, {"cache_key": "b", "expires_at": recent}]
    asyncio.run(Notifier(FakeService([]), spacing_seconds=0).run_once(NOW))
    assert [r["id"] for r in db.tables["api_request_logs"]] == [2]
    assert [r["cache_key"] for r in db.tables["api_cache"]] == ["b"]


def test_daily_step_clears_notifications_after_60_days_also_deleted_ones(db):
    old, recent = "2026-10-03T00:00:00+00:00", "2026-10-05T00:00:00+00:00"  # 60 days before NOW is 2026-10-04
    marked = {"read_at": recent, "dismissed_at": recent}  # the day it was sent counts, not the day it was deleted
    db.tables["notifications"] = [
        {"id": 1, "created_at": old}, {"id": 2, "created_at": old, **marked},
        {"id": 3, "created_at": recent}, {"id": 4, "created_at": recent, **marked},
    ]  # fmt: skip
    asyncio.run(Notifier(FakeService([]), spacing_seconds=0).run_once(NOW))
    assert [r["id"] for r in db.tables["notifications"]] == [3, 4]


def test_daily_step_completes_without_the_api_tables(db, monkeypatch):
    plain_table = db.table

    def table(name):
        if name in ("api_request_logs", "api_cache"):
            raise RuntimeError(f"relation public.{name} does not exist")
        return plain_table(name)

    monkeypatch.setattr(db, "table", table)
    asyncio.run(Notifier(FakeService([]), spacing_seconds=0).run_once(NOW))
    assert "daily" in [r["key"] for r in db.tables["notifier_state"]]


# -- API ----------------------------------------------------------------------------


def client_for(uid="fan", role=None):
    app.dependency_overrides[get_current_user] = lambda: {"id": uid, "app_metadata": {"role": role}}
    return TestClient(app)


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.clear()


def seed(db):
    db.tables["notifications"] = [
        {"id": i, "user_id": uid, "kind": "result", "title": f"n{i}", "body": "", "link": None, "image": None,
         "data": {}, "dedupe_key": f"k{i}", "created_at": f"2026-12-0{i}T00:00:00+00:00", "read_at": None}
        for i, uid in [(1, "fan"), (2, "fan"), (3, "fan"), (4, "other")]
    ]


def test_old_kick_offs_lose_their_note(db):
    seed(db)
    texts = ["La Liga · live now (scores are late)", "La Liga · live now", "Cup (women) · kick-off within 24 hours"]
    for row, text in zip(db.tables["notifications"], texts):
        row.update(kind="match_reminder", body=text)
    shown = [n["body"] for n in client_for().get("/api/v1/notifications/").json()["notifications"]]
    assert shown == ["Cup (women) · kick-off within 24 hours", "La Liga · live now", "La Liga · live now"]


def test_list_and_mark_read(db):
    seed(db)
    client = client_for()
    body = client.get("/api/v1/notifications/").json()
    assert [n["title"] for n in body["notifications"]] == ["n3", "n2", "n1"] and body["unread"] == 3

    assert client.post("/api/v1/notifications/read", json={"ids": [3, 4]}).json() == {"unread": 2}
    assert db.tables["notifications"][3]["read_at"] is None  # another user's notification is untouched
    assert [n["title"] for n in client.get("/api/v1/notifications/?unread_only=true").json()["notifications"]] == ["n2", "n1"]
    assert client.post("/api/v1/notifications/read", json={}).json() == {"unread": 0}

    assert client.delete("/api/v1/notifications/1").status_code == 204
    assert client_for("other").delete("/api/v1/notifications/2").status_code == 204  # not theirs: no effect
    assert len(client_for("fan").get("/api/v1/notifications/").json()["notifications"]) == 2


def test_a_deleted_one_is_never_shown_or_counted_again(db):
    seed(db)
    client = client_for()
    assert client.delete("/api/v1/notifications/3").status_code == 204
    for path, titles in (("", ["n2", "n1"]), ("?limit=2", ["n2", "n1"]), ("?unread_only=true", ["n2", "n1"])):
        body = client.get(f"/api/v1/notifications/{path}").json()
        assert [n["title"] for n in body["notifications"]] == titles and body["unread"] == 2
    assert client.post("/api/v1/notifications/read", json={"ids": [3]}).json() == {"unread": 2}
    db.tables["notifications"][2]["read_at"] = None  # not counted, whatever read_at says
    assert client.get("/api/v1/notifications/").json()["unread"] == 2
    # Only marked, and only this one.
    assert [bool(n.get("dismissed_at")) for n in db.tables["notifications"]] == [False, False, True, False]
    assert client.delete("/api/v1/notifications/3").status_code == 204  # again, e.g. from another tab
    assert "dismissed_at" not in client.get("/api/v1/notifications/").text and db.loop_calls == 0


def test_the_notifier_doesnt_send_a_deleted_one_again(db):
    db.tables["follows"] = [{"id": 1, "user_id": "fan", "entity_type": "club", "entity_id": 81, "name": "FC Barcelona", "crest": None}]
    svc = FakeService([match(4, "live")])
    asyncio.run(Notifier(svc, spacing_seconds=0).run_once(NOW))
    client = client_for()
    [kickoff] = client.get("/api/v1/notifications/").json()["notifications"]
    client.delete(f"/api/v1/notifications/{kickoff['id']}")
    asyncio.run(Notifier(svc, spacing_seconds=0).run_once(NOW + timedelta(minutes=5)))
    assert client.get("/api/v1/notifications/").json() == {"notifications": [], "unread": 0}
    # The next thing that happens in the match is sent.
    svc = FakeService([match(4, "finished", score={"home": 2, "away": 1, "winner": "home"})])
    asyncio.run(Notifier(svc, spacing_seconds=0).run_once(NOW + timedelta(hours=2)))
    assert [n["title"] for n in client.get("/api/v1/notifications/").json()["notifications"]] == ["FT: Barça 2–1 Real Madrid"]


def test_preferences_default_on_and_merge(db):
    client = client_for()
    prefs = client.get("/api/v1/notifications/preferences").json()["prefs"]
    assert all(prefs.values()) and "player" in prefs
    assert client.put("/api/v1/notifications/preferences", json={"prefs": {"player": False}}).json()["prefs"]["player"] is False
    assert client.put("/api/v1/notifications/preferences", json={"prefs": {"result": False}}).json()["prefs"]["player"] is False
    assert client.put("/api/v1/notifications/preferences", json={"prefs": {"spam": True}}).status_code == 422


def test_preferences_that_are_not_an_object_count_as_all_on(db):
    db.tables["notification_prefs"] = [{"user_id": "fan", "prefs": [1]}]
    client = client_for()
    resp = client.get("/api/v1/notifications/preferences")
    assert resp.status_code == 200 and all(resp.json()["prefs"].values())
    assert client.put("/api/v1/notifications/preferences", json={"prefs": {"player": False}}).json()["prefs"]["player"] is False
    assert db.tables["notification_prefs"][0]["prefs"]["player"] is False


@pytest.mark.parametrize("role", [None, "user"])
def test_test_notification_is_not_for_everyone(db, role):
    client = client_for(role=role)
    assert client.post("/api/v1/notifications/test").status_code == 403
    assert client.get("/api/v1/notifications/").json() == {"notifications": [], "unread": 0}


@pytest.mark.parametrize("role", ["moderator", "admin"])
def test_test_notification(db, role):
    client = client_for(role=role)
    created = client.post("/api/v1/notifications/test").json()
    assert created["title"] == "Notifications are working" and created["read_at"] is None
    assert client.get("/api/v1/notifications/").json()["unread"] == 1


def test_missing_tables_give_a_friendly_message(db):
    db.fail = 'relation "public.notifications" does not exist'
    resp = client_for().get("/api/v1/notifications/")
    assert resp.status_code == 503
    assert resp.json()["detail"] == "Notifications aren't available right now. Please try again in a moment."


# -- job status for the admin dashboard ---------------------------------------------


def job(job_db, name):
    return next(r["value"] for r in job_db.tables["notifier_state"] if r["key"] == f"job:{name}")


def test_clean_run_is_ok_and_records_the_league_step(db, job_status_db):
    notifier = Notifier(FakeService([]), spacing_seconds=0)
    stats = asyncio.run(notifier.run_once(NOW))
    assert notifier.issues == []
    assert run_status(stats, notifier.issues) == ("ok", "0 event(s), 0 notification(s) sent")
    assert job(job_status_db, "league_refresh")["state"] == "ok"


def test_skipped_steps_make_the_run_degraded(db, job_status_db):
    class NoMatches(FakeService):
        async def matches(self, *_):
            raise ProviderRateLimited("busy")

    db.tables["follows"] = [{"id": 1, "user_id": "fan", "entity_type": "club", "entity_id": 81, "name": "FC Barcelona", "crest": None}]
    notifier = Notifier(NoMatches([], standings={"PD": {"standings": []}}), spacing_seconds=0)
    stats = asyncio.run(notifier.run_once(NOW))
    state, detail = run_status(stats, notifier.issues)
    assert state == "degraded"
    assert detail.startswith(f"{len(notifier.issues)} step(s) skipped: matches unavailable (rate limit); ")
    assert "PD standings" not in detail and detail.endswith("more")


def test_failed_league_step_is_recorded_as_failed(db, job_status_db, monkeypatch):
    def broken(*_):
        raise RuntimeError("relation public.league_model_picks does not exist")

    monkeypatch.setattr(league, "ensure_model_picks", broken)
    notifier = Notifier(FakeService([]), spacing_seconds=0)
    asyncio.run(notifier.run_once(NOW))
    assert job(job_status_db, "league_refresh") == {
        "at": NOW.isoformat(), "state": "failed", "detail": "Model picks or grading failed (RuntimeError)",
    }  # fmt: skip
    assert run_status({"events": 0, "rows": 0}, notifier.issues)[0] == "degraded"


def test_job_status_never_breaks_a_run(db, job_status_db):
    job_status_db.fail = "relation public.notifier_state does not exist"
    asyncio.run(Notifier(FakeService([]), spacing_seconds=0).run_once(NOW))  # no exception
