import asyncio
import time

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.services.api_cache import ApiCache, CacheEntry
from app.services.football import FootballService, get_football_service
from app.services.providers import ProviderNotFound, ProviderRateLimited

BARCA = {"id": 81, "name": "FC Barcelona", "shortName": "Barça", "tla": "FCB", "crest": "https://crests/81.png"}
ALAVES = {"id": 263, "name": "Deportivo Alavés", "shortName": "Alavés", "tla": "ALA", "crest": "https://crests/263.png"}
LALIGA = {"id": 2014, "name": "Primera Division", "code": "PD", "type": "LEAGUE", "emblem": "https://e/pd.png"}
WORLD_CUP = {"id": 2000, "name": "FIFA World Cup", "code": "WC", "type": "CUP", "emblem": "https://e/wc.png"}


def fd_match(mid, home, away, status="FINISHED", score=(2, 1), comp=LALIGA, date="2026-10-31T20:00:00Z"):
    winner = None
    if status == "FINISHED":
        winner = "HOME_TEAM" if score[0] > score[1] else "AWAY_TEAM" if score[0] < score[1] else "DRAW"
    return {
        "id": mid,
        "utcDate": date,
        "status": status,
        "matchday": 11,
        "stage": "REGULAR_SEASON",
        "competition": comp,
        "homeTeam": home,
        "awayTeam": away,
        "venue": "Camp Nou",
        "score": {
            "winner": winner,
            "duration": "REGULAR",
            "fullTime": {"home": score[0] if winner else None, "away": score[1] if winner else None},
            "halfTime": {"home": 1, "away": 0},
        },
        "referees": [{"name": "Ref One", "type": "REFEREE"}],
    }


class FakeProvider:
    def __init__(self, name, responses):
        self.name = name
        self.responses = responses
        self.calls = []

    async def get(self, path, params=None):
        self.calls.append((path, params))
        value = self.responses.get(path)
        if isinstance(value, Exception):
            raise value
        if value is None:
            raise ProviderNotFound()
        return value

    async def aclose(self):
        pass


FD_RESPONSES = {
    "matches": {
        "matches": [
            fd_match(2, BARCA, ALAVES, "TIMED", date="2026-11-22T13:00:00Z"),
            fd_match(1, ALAVES, BARCA, "IN_PLAY", comp=WORLD_CUP, date="2026-11-21T13:00:00Z"),
        ]
    },
    "matches/564732": fd_match(564732, BARCA, ALAVES, score=(6, 1)),
    "matches/564732/head2head": {
        "aggregates": {"homeTeam": {"wins": 0}},  # free tier returns zeros
        "matches": [
            fd_match(10, BARCA, ALAVES, score=(3, 0), date="2025-01-10T20:00:00Z"),
            fd_match(11, ALAVES, BARCA, score=(1, 1), date="2025-09-10T20:00:00Z"),
            fd_match(12, ALAVES, BARCA, score=(2, 1), date="2024-03-10T20:00:00Z"),
            fd_match(564732, BARCA, ALAVES, score=(6, 1)),  # the match itself
            fd_match(13, ALAVES, BARCA, "TIMED", date="2027-04-01T20:00:00Z"),  # a later meeting
        ],
    },
    "teams/81": {
        **BARCA,
        "area": {"name": "Spain", "code": "ESP"},
        "venue": "Camp Nou",
        "founded": 1899,
        "coach": {"name": "Hansi Flick", "nationality": "Germany"},
        "runningCompetitions": [LALIGA],
        "squad": [
            {"id": 3548, "name": "Dominik Livaković", "position": "Goalkeeper", "dateOfBirth": "1995-01-09", "nationality": "Croatia"},
            {"id": 37428, "name": "Raphinha", "position": "Offence", "dateOfBirth": "1996-12-14", "nationality": "Brazil"},
        ],
    },
    "teams/81/matches": {
        "matches": [
            fd_match(20, BARCA, ALAVES, score=(2, 0), date="2026-10-01T20:00:00Z"),
            fd_match(21, ALAVES, BARCA, score=(1, 1), date="2026-10-08T20:00:00Z"),
            fd_match(22, ALAVES, BARCA, score=(2, 0), date="2026-10-15T20:00:00Z"),
            fd_match(30, BARCA, ALAVES, "SCHEDULED", date="2027-05-30T20:00:00Z"),
            fd_match(31, BARCA, ALAVES, "TIMED", date="2026-11-22T13:00:00Z"),
        ]
    },
    "persons/37428": {
        "id": 37428,
        "name": "Raphinha",
        "section": "Offence",
        "position": None,
        "dateOfBirth": "1996-12-14",
        "nationality": "Brazil",
        "shirtNumber": 11,
        "currentTeam": {**BARCA, "runningCompetitions": [LALIGA], "contract": {"start": "2022-07", "until": "2028-06"}},
    },
    "competitions/PD/scorers": {
        "competition": LALIGA,
        "scorers": [{"player": {"id": 37428, "name": "Raphinha"}, "team": BARCA, "playedMatches": 11, "goals": 15, "assists": 2, "penalties": 3}],
    },
}

TSDB_RESPONSES = {
    "searchplayers.php": {
        "player": [
            {"strPlayer": "Raphinha", "strSport": "Rugby", "strTeam": "Some Rugby Club", "strCutout": "https://rugby.png"},
            {"idPlayer": "34163304", "strPlayer": "Raphinha", "strSport": "Soccer", "strTeam": "Barcelona", "strNationality": "Brazil", "strCutout": "https://photo.png"},
        ]
    },
    "lookupplayer.php": {
        "players": [
            {"idPlayer": "34163304", "strPlayer": "Raphinha", "strHeight": "1.76 m (5 ft 9 1⁄2 in)", "strSide": "Left", "strBirthLocation": "Porto Alegre, Brazil"}
        ]
    },
}


@pytest.fixture
def fakes():
    fd = FakeProvider("football-data.org", dict(FD_RESPONSES))
    tsdb = FakeProvider("thesportsdb", dict(TSDB_RESPONSES))
    svc = FootballService(cache=ApiCache(), fd=fd, tsdb=tsdb)
    app.dependency_overrides[get_current_user] = lambda: {"id": "user-1", "app_metadata": {}}
    app.dependency_overrides[get_football_service] = lambda: svc
    yield fd, tsdb
    app.dependency_overrides.clear()


@pytest.fixture
def client(fakes):
    return TestClient(app)


def test_requires_authentication():
    app.dependency_overrides.clear()
    resp = TestClient(app).get("/api/v1/football/matches")
    assert resp.status_code == 401


def test_shootout_scores_exclude_penalties():
    from app.services.football import normalize_match

    raw = fd_match(7, BARCA, ALAVES)
    raw["score"] = {
        "winner": "AWAY_TEAM",
        "duration": "PENALTY_SHOOTOUT",
        "fullTime": {"home": 4, "away": 5},  # provider adds shootout kicks
        "halfTime": {"home": 0, "away": 1},
        "regularTime": {"home": 1, "away": 1},
        "extraTime": {"home": 0, "away": 0},
        "penalties": {"home": 3, "away": 4},
    }
    s = normalize_match(raw)["score"]
    assert (s["home"], s["away"]) == (1, 1)
    assert s["winner"] == "draw" and s["advanced"] == "away"
    assert s["penalties"] == {"home": 3, "away": 4}


def test_extra_time_result_counts_as_a_win():
    from app.services.football import normalize_match

    raw = fd_match(8, BARCA, ALAVES)
    raw["score"] = {
        "winner": "HOME_TEAM",
        "duration": "EXTRA_TIME",
        "fullTime": {"home": 3, "away": 2},
        "halfTime": {"home": 0, "away": 1},
        "regularTime": {"home": 2, "away": 2},
        "extraTime": {"home": 1, "away": 0},
    }
    s = normalize_match(raw)["score"]
    assert (s["home"], s["away"], s["winner"], s["advanced"], s["penalties"]) == (3, 2, "home", "home", None)


def test_matches_are_normalized_and_sorted(client):
    resp = client.get("/api/v1/football/matches", params={"date_from": "2026-11-20", "date_to": "2026-11-25"})
    assert resp.status_code == 200
    matches = resp.json()["matches"]
    assert [m["id"] for m in matches] == [1, 2]
    live, upcoming = matches
    assert live["status"] == "live" and live["is_international"] is True
    assert upcoming["status"] == "scheduled" and upcoming["is_international"] is False
    assert upcoming["home_team"]["short_name"] == "Barça"
    assert upcoming["score"]["home"] is None


def test_matches_passes_filters_to_provider(client, fakes):
    fd, _ = fakes
    client.get("/api/v1/football/matches", params={"date_from": "2026-11-20", "date_to": "2026-11-22", "competitions": "PD,CL", "status": "finished"})
    path, params = fd.calls[-1]
    assert path == "matches"
    # provider's dateTo is exclusive, so the inclusive 22nd becomes 23rd
    assert params == {"dateFrom": "2026-11-20", "dateTo": "2026-11-23", "competitions": "PD,CL", "status": "FINISHED"}


@pytest.mark.parametrize(
    "params",
    [
        {"date_from": "2026-11-01", "date_to": "2026-11-11"},  # 11 days inclusive
        {"date_from": "2026-11-20", "date_to": "2026-11-19"},  # reversed
        {"competitions": "pd; drop"},
        {"status": "bogus"},
    ],
)
def test_matches_rejects_bad_input(client, params):
    assert client.get("/api/v1/football/matches", params=params).status_code == 422


def test_live_is_marked_delayed(client):
    body = client.get("/api/v1/football/matches/live").json()
    assert body["meta"]["delayed"] is True and body["meta"]["note"] == "Scores can be a few minutes late."


def test_live_minute_passed_through_when_provided(client, fakes):
    fd, _ = fakes
    live = fd_match(5, BARCA, ALAVES, "IN_PLAY")
    fd.responses["matches"] = {"matches": [{**live, "minute": 67, "injuryTime": None}, fd_match(6, ALAVES, BARCA, "PAUSED")]}
    matches = client.get("/api/v1/football/matches/live").json()["matches"]
    assert [(m["status"], m["minute"]) for m in matches] == [("live", 67), ("halftime", None)]


def test_match_detail_computes_head_to_head(client):
    body = client.get("/api/v1/football/matches/564732").json()
    assert body["match"]["score"] == {
        "home": 6, "away": 1, "half_time": {"home": 1, "away": 0}, "winner": "home", "duration": "REGULAR",
        "penalties": None, "advanced": None,
    }
    assert body["match"]["referee"] == "Ref One"
    assert body["head_to_head"]["summary"] == {
        "matches": 3, "home_team_wins": 1, "away_team_wins": 1, "draws": 1, "total_goals": 8,
    }
    assert [m["id"] for m in body["head_to_head"]["matches"]] == [11, 10, 12]  # earlier only, newest first
    assert body["meta"]["unavailable"] == ["match_statistics"]


def test_match_detail_without_head_to_head(client, fakes):
    fd, _ = fakes
    fd.responses["matches/564732/head2head"] = ProviderRateLimited()
    body = client.get("/api/v1/football/matches/564732").json()
    assert body["match"]["id"] == 564732
    assert body["head_to_head"] is None


def test_team_detail_with_squad_groups(client):
    team = client.get("/api/v1/football/teams/81").json()["team"]
    assert team["name"] == "FC Barcelona" and team["is_featured"] is True
    assert team["coach"]["name"] == "Hansi Flick"
    assert [p["position_group"] for p in team["squad"]] == ["GK", "ATT"]
    assert team["squad"][0]["age"] is not None


def test_team_results_include_form(client):
    body = client.get("/api/v1/football/teams/81/matches", params={"status": "finished"}).json()
    assert [m["id"] for m in body["matches"]] == [22, 21, 20]
    assert body["form"] == ["L", "D", "W"]  # Alavés 2-0 away loss, 1-1, 2-0 home win


def test_team_fixtures_and_results_share_one_cached_call(client, fakes):
    fd, _ = fakes
    fixtures = client.get("/api/v1/football/teams/81/matches", params={"status": "scheduled", "limit": 1}).json()
    results = client.get("/api/v1/football/teams/81/matches", params={"status": "finished", "limit": 2}).json()
    assert [m["id"] for m in fixtures["matches"]] == [31]  # nearest upcoming, not end of season
    assert fixtures["form"] is None
    assert [m["id"] for m in results["matches"]] == [22, 21]
    assert sum(1 for path, _ in fd.calls if path == "teams/81/matches") == 1


def test_player_detail_enriched_with_soccer_profile_and_stats(client):
    body = client.get("/api/v1/football/players/37428").json()
    player = body["player"]
    assert player["profile"]["photo_url"] == "https://photo.png"  # not the rugby player
    # detail lookup fills fields the search summary lacks
    assert player["profile"]["height"] == "1.76 m (5 ft 9 1⁄2 in)"
    assert player["profile"]["preferred_foot"] == "Left"
    assert player["position_group"] == "ATT"
    assert player["contract"] == {"start": "2022-07", "until": "2028-06"}
    assert body["season_stats"][0]["goals"] == 15
    assert body["season_stats"][0]["competition"]["code"] == "PD"
    assert body["club_record"] is None  # no league fixtures available: no club context


def test_player_detail_includes_the_clubs_league_record(client, fakes):
    fd, _ = fakes
    fd.responses["competitions/PD/matches"] = {
        "matches": [
            fd_match(20, BARCA, ALAVES, score=(3, 0)),
            fd_match(21, ALAVES, BARCA, score=(2, 2)),
            fd_match(22, ALAVES, BARCA, score=(1, 0)),
            fd_match(23, BARCA, ALAVES, "TIMED"),  # not played yet
        ]
    }
    record = client.get("/api/v1/football/players/37428").json()["club_record"]
    assert record["competition"]["code"] == "PD"
    assert {k: record[k] for k in ("played", "won", "drawn", "lost", "goals_for", "goals_against", "clean_sheets")} == {
        "played": 3, "won": 1, "drawn": 1, "lost": 1, "goals_for": 5, "goals_against": 3, "clean_sheets": 1,
    }  # fmt: skip


SPAIN_NT = {"id": 760, "name": "Spain", "shortName": "Spain", "tla": "ESP", "crest": "https://crests/760.svg"}
YAMAL = {"id": 202283, "name": "Lamine Yamal", "position": "Right Winger", "dateOfBirth": "2007-07-13", "nationality": "Spain"}


def _national_team_player(fd):
    """The provider lists Yamal's national team as his current team (no club competitions)."""
    fd.responses["persons/202283"] = {**YAMAL, "currentTeam": {**SPAIN_NT, "runningCompetitions": [WORLD_CUP]}}
    fd.responses["teams/81"] = {**fd.responses["teams/81"], "squad": [*fd.responses["teams/81"]["squad"], YAMAL]}
    fd.responses["competitions/PD/scorers"] = {
        "competition": LALIGA,
        "scorers": [{"player": {"id": 202283, "name": "Lamine Yamal"}, "team": BARCA, "competition": LALIGA,
                     "playedMatches": 15, "goals": 12, "assists": 11, "penalties": 0}],
    }  # fmt: skip


@pytest.mark.parametrize("query", ["?team=81", ""])
def test_player_listed_with_national_team_gets_club_stats(client, fakes, query):
    fd, _ = fakes
    _national_team_player(fd)
    body = client.get(f"/api/v1/football/players/202283{query}").json()
    assert body["player"]["current_team"]["id"] == 81  # the club, from the linking page or the scorers lists
    assert body["player"]["national_team"]["name"] == "Spain"
    assert [(s["competition"]["code"], s["goals"], s["assists"]) for s in body["season_stats"]] == [("PD", 12, 11)]


def test_wrong_team_hint_is_ignored(client, fakes):
    fd, _ = fakes
    _national_team_player(fd)
    fd.responses["teams/263"] = {**ALAVES, "runningCompetitions": [LALIGA], "squad": []}
    body = client.get("/api/v1/football/players/202283?team=263").json()
    assert body["player"]["current_team"]["id"] == 81  # not in Alavés' squad: found via the scorers lists


def test_club_players_are_unchanged(client):
    body = client.get("/api/v1/football/players/37428?team=999").json()
    assert body["player"]["current_team"]["id"] == 81
    assert body["player"]["national_team"] is None


def test_player_detail_survives_enrichment_failure(client, fakes):
    _, tsdb = fakes
    tsdb.responses["searchplayers.php"] = ProviderRateLimited()
    body = client.get("/api/v1/football/players/37428").json()
    assert body["player"]["profile"] is None
    assert body["player"]["name"] == "Raphinha"


def test_player_profile_falls_back_to_search_summary(client, fakes):
    _, tsdb = fakes
    tsdb.responses["lookupplayer.php"] = ProviderRateLimited()
    profile = client.get("/api/v1/football/players/37428").json()["player"]["profile"]
    assert profile["photo_url"] == "https://photo.png"
    assert profile["height"] is None


def test_provider_errors_map_to_generic_messages(client, fakes):
    fd, _ = fakes
    fd.responses["teams/81"] = ProviderRateLimited()
    resp = client.get("/api/v1/football/teams/81")
    assert resp.status_code == 503
    assert "rate limit" in resp.json()["detail"]


def test_unknown_team_is_404(client):
    assert client.get("/api/v1/football/teams/999").status_code == 404


def test_responses_are_cached(client, fakes):
    fd, _ = fakes
    client.get("/api/v1/football/teams/81")
    client.get("/api/v1/football/teams/81")
    assert sum(1 for path, _ in fd.calls if path == "teams/81") == 1


def test_team_catalog_is_public_and_ordered(fakes):
    fd, _ = fakes
    club = lambda i, name: {"id": i, "name": name, "shortName": name, "tla": name[:3].upper(), "crest": f"https://c/{i}.png"}
    fd.responses["competitions/PD/teams"] = {"competition": {"name": "Primera Division"}, "teams": [club(78, "Atletico"), {**club(81, "FC Barcelona"), "clubColors": "Red / Blue"}]}
    fd.responses["competitions/PL/teams"] = {"competition": {"name": "Premier League"}, "teams": [club(57, "Arsenal")]}
    for code in ("BL1", "SA", "FL1"):
        fd.responses[f"competitions/{code}/teams"] = ProviderRateLimited()  # skipped, not fatal
    fd.responses["competitions/EC/teams"] = {"teams": [{"id": 760, "name": "Spain", "tla": "ESP", "crest": "https://c/760.svg"}]}
    fd.responses["competitions/WC/teams"] = {"teams": [{"id": 762, "name": "Argentina", "tla": "ARG", "crest": "https://c/762.png"}]}

    app.dependency_overrides.pop(get_current_user, None)  # no sign-in needed
    rows = TestClient(app).get("/api/v1/teams/catalog").json()
    assert [r["name"] for r in rows] == ["FC Barcelona", "Atletico", "Arsenal", "Argentina", "Spain"]
    assert rows[0]["league"] == "La Liga" and rows[0]["logo_url"] == "https://c/81.png"
    assert rows[-1] == {"id": 760, "name": "Spain", "short_name": "Spain", "tla": "ESP", "league": "International", "flag_url": "https://c/760.svg", "logo_url": None, "club_colors": None}
    assert [r["club_colors"] for r in rows] == ["Red / Blue", None, None, None, None]  # as sent, or None


def test_catalog_squad_only_for_catalog_clubs(fakes):
    fd, _ = fakes
    fd.responses["competitions/PD/teams"] = {"competition": {"name": "Primera Division"}, "teams": [{**BARCA}]}
    for code in ("PL", "BL1", "SA", "FL1", "EC", "WC"):
        fd.responses[f"competitions/{code}/teams"] = {"teams": []}
    app.dependency_overrides.pop(get_current_user, None)  # public
    client = TestClient(app)
    squad = client.get("/api/v1/teams/catalog/81/squad").json()
    assert [p["name"] for p in squad] == ["Dominik Livaković", "Raphinha"]  # goalkeeper first
    assert set(squad[0]) == {"id", "name", "position", "position_group", "nationality"}
    assert client.get("/api/v1/teams/catalog/86/squad").status_code == 404  # not in catalogue


def test_la_liga_has_one_name_everywhere(fakes):
    """football-data calls it "Primera Division". Other names stay as they are."""
    fd, _ = fakes
    fd.responses["competitions"] = {"competitions": [LALIGA, {"id": 2021, "code": "PL", "name": "Premier League"}]}
    fd.responses["matches/9"] = fd_match(9, BARCA, ALAVES)
    fd.responses["competitions/PD/standings"] = {"competition": LALIGA, "standings": []}
    fd.responses["competitions/PD/scorers"] = {"competition": LALIGA, "scorers": []}
    client = TestClient(app)
    get = lambda path: client.get(f"/api/v1/football/{path}").json()
    assert [c["name"] for c in get("competitions")["competitions"]] == ["La Liga", "Premier League"]
    assert get("matches/9")["match"]["competition"] == {"id": 2014, "code": "PD", "name": "La Liga", "type": "LEAGUE", "emblem": "https://e/pd.png", "is_international": False}
    assert get("competitions/PD/standings")["competition"]["name"] == get("competitions/PD/scorers")["competition"]["name"] == "La Liga"
    assert "Primera" not in client.get("/api/v1/football/matches/9").text


# -- crests of a finished league round: from what is saved, never a request ---------------------------------------------------
class SavedStore:
    def __init__(self, **payloads):
        self.payloads, self.asked = payloads, []

    def get(self, key):
        self.asked.append(key)
        code = key.split("/")[1]
        return CacheEntry(self.payloads[code], fetched_at=0, expires_at=1) if code in self.payloads else None  # long expired

    def set(self, *args):
        raise AssertionError("nothing is saved")


@pytest.mark.parametrize("demo", [False, True])
def test_saved_teams_come_from_old_team_lists_without_a_request(monkeypatch, demo):
    monkeypatch.setenv("DEMO_MODE", "1" if demo else "0")
    fd = FakeProvider("football-data.org", {})
    store = SavedStore(PD={"teams": [{**BARCA, "squad": [{"id": 1}]}, {"id": None, "name": "Nobody"}]})
    svc = FootballService(cache=ApiCache(store), fd=fd, tsdb=FakeProvider("thesportsdb", {}))
    teams = asyncio.run(svc.saved_teams(["PD", "CL"]))
    assert list(teams) == ["FC Barcelona"] and "squad" not in teams["FC Barcelona"]
    assert teams["FC Barcelona"]["short_name"] == "Barça" and teams["FC Barcelona"]["crest"]
    assert fd.calls == [] and svc.cache.memory_entries() == 0
    asyncio.run(svc.saved_teams(["PD", "CL"]))
    assert len(store.asked) == 2  # kept for a while

    store.payloads["CL"] = {"teams": [ALAVES]}
    now = time.time()
    monkeypatch.setattr("app.services.football.time.time", lambda: now + 601)  # a list was missing: looked at again soon
    assert len(asyncio.run(svc.saved_teams(["PD", "CL"]))) == 2
    monkeypatch.setattr("app.services.football.time.time", lambda: now + 80_000)
    assert len(asyncio.run(svc.saved_teams(["PD", "CL"]))) == 2 and len(store.asked) == 4
