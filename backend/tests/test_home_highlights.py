"""Public homepage highlights: featured club, biggest matches, top scorers."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.api_cache import ApiCache
from app.services.football import FootballService, get_football_service
from app.services.highlights import big_matches, top_scorers
from app.services.providers import ProviderRateLimited
from tests.test_football_api import FakeProvider, fd_match

LALIGA = {"id": 2014, "name": "Primera Division", "code": "PD", "type": "LEAGUE", "emblem": "e"}
CL = {"id": 2001, "name": "UEFA Champions League", "code": "CL", "type": "CUP", "emblem": "e"}


def team(tid, name):
    return {"id": tid, "name": name, "shortName": name, "tla": name[:3].upper(), "crest": f"c{tid}"}


BARCA, MADRID, ATLETI, GETAFE, ALAVES = team(81, "Barcelona"), team(86, "Real Madrid"), team(78, "Atlético"), team(82, "Getafe"), team(263, "Alavés")


def table(*teams):
    return {
        "competition": LALIGA,
        "season": {},
        "standings": [
            {
                "type": "TOTAL",
                "table": [
                    {"position": i + 1, "team": t, "playedGames": 14, "points": 40 - 3 * i, "won": 1, "draw": 1, "lost": 1}
                    for i, t in enumerate(teams)
                ],
            }
        ],
    }


def scorer(pid, name, t, goals, played=14):
    return {"player": {"id": pid, "name": name}, "team": t, "goals": goals, "assists": 1, "playedMatches": played}


def responses():
    upcoming = [
        fd_match(1, GETAFE, ALAVES, "TIMED", date="2026-12-06T15:00:00Z"),
        fd_match(2, MADRID, BARCA, "TIMED", date="2026-12-07T20:00:00Z"),
        fd_match(3, ATLETI, GETAFE, "TIMED", date="2026-12-06T18:00:00Z"),
        fd_match(4, BARCA, ATLETI, "TIMED", comp=CL, date="2026-12-09T20:00:00Z"),
    ]
    return {
        "competitions/PD/standings": table(BARCA, MADRID, ATLETI, ALAVES, GETAFE),
        "competitions/PD/scorers": {"competition": LALIGA, "scorers": [scorer(10, "Lewandowski", BARCA, 12), scorer(11, "Mbappé", MADRID, 12, 13)]},
        "competitions/PL/scorers": {"competition": {"code": "PL", "name": "Premier League"}, "scorers": [scorer(20, "Haaland", team(65, "City"), 15)]},
        "teams/81": {**BARCA, "venue": "Camp Nou", "squad": []},
        "teams/81/matches": {
            "matches": [
                fd_match(5, BARCA, GETAFE, score=(3, 0), date="2026-11-29T20:00:00Z"),
                fd_match(6, ALAVES, BARCA, score=(1, 1), date="2026-11-22T20:00:00Z"),
                fd_match(2, MADRID, BARCA, "TIMED", date="2026-12-07T20:00:00Z"),
            ]
        },
        "matches": {"matches": upcoming},
    }


@pytest.fixture
def setup():
    fd = FakeProvider("football-data.org", responses())  # unknown paths raise ProviderNotFound
    tsdb = FakeProvider("thesportsdb", {"searchplayers.php": {"player": [
        {"strPlayer": "Haaland", "strSport": "Soccer", "strTeam": "City", "strCutout": "https://tsdb/haaland.png"},
    ]}})  # fmt: skip
    svc = FootballService(cache=ApiCache(), fd=fd, tsdb=tsdb)
    app.dependency_overrides[get_football_service] = lambda: svc
    yield TestClient(app), fd
    app.dependency_overrides.clear()


def test_highlights_are_public_and_complete(setup):
    client, _ = setup
    resp = client.get("/api/v1/home/highlights")  # no sign-in
    assert resp.status_code == 200
    body = resp.json()

    featured = body["featured"]
    assert featured["team"]["name"] == "Barcelona"
    assert featured["next_match"]["id"] == 2
    assert featured["last_match"]["id"] == 5
    assert featured["form"] == ["W", "D"]
    table = featured["table"]
    assert {k: table[k] for k in ("position", "of", "points", "league")} == {"position": 1, "of": 5, "points": 40, "league": "PD"}
    assert [r["team"]["name"] for r in table["rows"]] == ["Barcelona", "Real Madrid", "Atlético", "Alavés"]

    # 1st v 3rd in the Champions League, then 2nd v 1st; Getafe v Alavés is left out.
    assert [b["match"]["id"] for b in body["big_matches"]] == [4, 2, 3]
    assert body["big_matches"][1]["home_place"] == {"position": 2, "league": "PD"}

    assert [s["player"]["name"] for s in body["top_scorers"]] == ["Haaland", "Mbappé", "Lewandowski"]
    # Photos from TheSportsDB, matched by name; no match means no photo.
    assert [s["photo_url"] for s in body["top_scorers"]] == ["https://tsdb/haaland.png", None, None]


def test_highlights_are_cached(setup):
    client, fd = setup
    client.get("/api/v1/home/highlights")
    calls = len(fd.calls)
    client.get("/api/v1/home/highlights")
    assert len(fd.calls) == calls


def test_missing_parts_are_null(setup):
    client, fd = setup
    fd.responses["matches"] = ProviderRateLimited()
    fd.responses["teams/81"] = ProviderRateLimited()
    body = client.get("/api/v1/home/highlights").json()
    assert body["big_matches"] is None and body["featured"] is None
    assert body["top_scorers"]


def test_big_matches_skip_unknown_teams_and_started_games():
    m = lambda mid, status="scheduled", away=True: {  # noqa: E731
        "id": mid,
        "status": status,
        "utc_date": "2026-12-06T15:00:00Z",
        "competition": {"code": "PD"},
        "home_team": {"id": 1},
        "away_team": {"id": 2} if away else None,
    }
    positions = {1: (1, 20, "PD"), 2: (2, 20, "PD")}
    assert big_matches([m(1, "live"), m(2, away=False), m(3)], positions) == [
        {"match": m(3), "home_place": {"position": 1, "league": "PD"}, "away_place": {"position": 2, "league": "PD"}, "score": 1.95}
    ]


def test_top_scorers_tiebreak_on_fewer_games():
    rows = top_scorers([{"competition": {"code": "PD"}, "scorers": [
        {"player": {"id": 1, "name": "A"}, "goals": 10, "played": 14},
        {"player": {"id": 2, "name": "B"}, "goals": 10, "played": 12},
        {"player": {"id": None, "name": "?"}, "goals": 30, "played": 1},
    ]}], limit=2)  # fmt: skip
    assert [r["player"]["name"] for r in rows] == ["B", "A"]
