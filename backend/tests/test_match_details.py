"""Scorecard details (events and lineups) from Highlightly."""

import asyncio
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.services.api_cache import ApiCache
from app.services.football import FootballService, get_football_service
from app.services.match_details import find_highlightly_match, normalize_events, normalize_lineups
from app.services.providers import HighlightlyProvider, ProviderRateLimited
from tests.test_football_api import FakeProvider, fd_match

BARCA = {"id": 81, "name": "FC Barcelona", "shortName": "Barça", "tla": "FCB", "crest": "c81"}
VILLARREAL = {"id": 94, "name": "Villarreal CF", "shortName": "Villarreal", "tla": "VIL", "crest": "c94"}
LALIGA = {"id": 2014, "name": "Primera Division", "code": "PD", "type": "LEAGUE", "emblem": "e"}
EURO = {"id": 2018, "name": "European Championship", "code": "EC", "type": "CUP", "emblem": "e"}
KICKOFF = "2026-11-22T13:00:00Z"

HL_HOME, HL_AWAY = 450963, 454367


def hl_team(tid, name):
    return {"id": tid, "name": name, "logo": f"https://hl/{tid}.png"}


HL_MATCHES = {
    "data": [
        {"id": 111, "date": "2026-11-22T20:00:00.000Z", "homeTeam": hl_team(1, "Getafe"), "awayTeam": hl_team(2, "Atlético Madrid")},
        {"id": 999, "date": "2026-11-22T13:00:00.000Z", "homeTeam": hl_team(HL_HOME, "Barcelona"), "awayTeam": hl_team(HL_AWAY, "Villarreal")},
    ],
    "pagination": {},
    "plan": {},
}


def ev(team_id, time, kind, player, **extra):
    return {
        "team": {"id": team_id, "name": "x"},
        "time": time,
        "type": kind,
        "player": player,
        "playerId": extra.get("pid"),
        "assist": extra.get("assist"),
        "substituted": extra.get("substituted"),
    }


HL_EVENTS = [
    ev(HL_AWAY, "7", "Goal", "Tani Oluwaseyi", assist="Alberto Moleiro"),
    ev(HL_AWAY, "5", "Goal", "Tajon Buchanan"),
    ev(HL_HOME, "90+1", "Goal", "Robert Lewandowski", assist="Pedri"),
    ev(HL_HOME, "62", "Substitution", "Pablo Gavira", pid=8, substituted="Fermín"),
    ev(HL_AWAY, "11", "Yellow Card", "Pape Gueye"),
    ev(HL_HOME, "40", "Own Goal", "Renato Veiga"),
    ev(HL_HOME, "55", "VAR Penalty", "Lamine Yamal"),
]


def p(name, number, position="Midfielder"):
    return {"id": number, "name": name, "number": number, "position": position}


HL_LINEUPS = {
    "homeTeam": {
        **hl_team(HL_HOME, "Barcelona"),
        "formation": "4-3-3",
        "initialLineup": [[p("Joan García", 1, "Goalkeeper")], [p("Koundé", 23), p("Cubarsí", 2)], [p("Pedri", 8)]],
        "substitutes": [p("Fermín López", 16)],
    },
    "awayTeam": {
        **hl_team(HL_AWAY, "Villarreal"),
        "formation": "4-4-2",
        "initialLineup": [[p("Luiz Júnior", 1, "Goalkeeper")], [p("Moleiro", 20)]],
        "substitutes": [],
    },
}


def hl_responses():
    return {"matches": HL_MATCHES, "events/999": HL_EVENTS, "lineups/999": HL_LINEUPS}


class FakeHL(FakeProvider):
    configured = True


@pytest.fixture
def setup():
    fd = FakeProvider(
        "football-data.org",
        {
            "matches/1": fd_match(1, BARCA, VILLARREAL, score=(3, 2), date=KICKOFF),
            "matches/2": fd_match(2, BARCA, VILLARREAL, "TIMED", date="2027-01-10T20:00:00Z"),
            "matches/3": fd_match(3, BARCA, VILLARREAL, score=(1, 0), comp=EURO, date=KICKOFF),
            "matches/4": fd_match(4, {**BARCA, "id": 5, "name": "Sevilla FC", "shortName": "Sevilla"}, VILLARREAL, date=KICKOFF),
        },
    )
    hl = FakeHL("highlightly", hl_responses())
    svc = FootballService(cache=ApiCache(), fd=fd, tsdb=FakeProvider("thesportsdb", {}), hl=hl)
    app.dependency_overrides[get_current_user] = lambda: {"id": "user-1", "app_metadata": {}}
    app.dependency_overrides[get_football_service] = lambda: svc
    yield TestClient(app), svc, hl
    app.dependency_overrides.clear()


def test_details_for_a_finished_league_match(setup):
    client, _, hl = setup
    resp = client.get("/api/v1/football/matches/1/details")
    assert resp.status_code == 200
    body = resp.json()
    assert body["available"] is True and body["reason"] is None
    events = body["events"]
    assert [e["minute"] for e in events] == ["5", "7", "11", "40", "55", "62", "90+1"]
    first, second = events[0], events[1]
    assert first == {**first, "type": "goal", "side": "away", "player": "Tajon Buchanan", "assist": None}
    assert second["assist"] == "Alberto Moleiro"
    sub = next(e for e in events if e["type"] == "substitution")
    # Names come from the lineup when the ids match; the player coming on is found by name.
    assert sub["side"] == "home" and sub["player"] == "Pedri" and sub["player_in"] == "Fermín López"
    assert next(e for e in events if e["minute"] == "40")["type"] == "own_goal"
    assert next(e for e in events if e["minute"] == "55")["type"] == "var"
    assert body["lineups"]["home"]["formation"] == "4-3-3"
    assert body["lineups"]["home"]["starting"][1][0]["name"] == "Koundé"
    assert body["lineups"]["away"]["substitutes"] == []
    # The substitute coming on is linked to the bench by name.
    assert sub["player_in_id"] == 16
    assert ("matches", {"date": "2026-11-22", "leagueName": "La Liga", "timezone": "UTC"}) in hl.calls


def test_finished_details_are_cached(setup):
    client, _, hl = setup
    client.get("/api/v1/football/matches/1/details")
    client.get("/api/v1/football/matches/1/details")
    assert len(hl.calls) == 3  # list, events, lineups — once


def held_for(svc, key):
    """Seconds that the cache keeps what it has under a key with this in it."""
    (entry,) = [e for k, e in svc.cache._memory.items() if key in k]
    return round(entry.expires_at - entry.fetched_at)


def kicked_off(svc, status, score):
    """Barça vs Villarreal, today."""
    today = datetime.now(timezone.utc).replace(microsecond=0)
    match = fd_match(1, BARCA, VILLARREAL, status, score=score, date=today.strftime("%Y-%m-%dT%H:%M:%SZ"))
    match["score"]["fullTime"] = {"home": score[0], "away": score[1]}
    svc.fd.responses["matches/1"] = match
    return {"data": [{**HL_MATCHES["data"][1], "date": today.isoformat()}]}


def test_during_a_match_only_the_events_are_asked_for_again_and_again(setup):
    client, svc, hl = setup
    hl.responses["matches"] = kicked_off(svc, "IN_PLAY", (2, 2))
    assert client.get("/api/v1/football/matches/1/details").json()["live"] is True
    assert (held_for(svc, "events/999"), held_for(svc, "lineups/999")) == (3 * 60, 3 * 3600)


def test_a_line_up_that_is_not_there_yet_is_asked_for_again_soon(setup):
    client, svc, hl = setup
    hl.responses |= {"matches": kicked_off(svc, "IN_PLAY", (2, 2)), "lineups/999": {}}
    client.get("/api/v1/football/matches/1/details")
    assert held_for(svc, "lineups/999") == 3 * 60


@pytest.mark.parametrize("score, kept", [((2, 2), 30 * 86400), ((3, 2), 30 * 60)])
def test_events_without_the_last_goal_are_not_kept_for_30_days(setup, score, kept):
    """HL_EVENTS has two goals for each side. The other provider can be behind at full time."""
    client, svc, hl = setup
    hl.responses["matches"] = kicked_off(svc, "FINISHED", score)
    client.get("/api/v1/football/matches/1/details")
    assert (held_for(svc, "events/999"), held_for(svc, "lineups/999")) == (kept, 30 * 86400)


def test_after_that_day_they_are_kept_as_they_are(setup):
    client, svc, _ = setup  # 3-2, with four goals in the events
    client.get("/api/v1/football/matches/1/details")
    assert held_for(svc, "events/999") == 30 * 86400


@pytest.mark.parametrize(
    "match_id, reason",
    [(2, "not_started"), (3, "not_covered"), (4, "not_found")],
)
def test_reasons_when_nothing_to_show(setup, match_id, reason):
    client, _, _ = setup
    body = client.get(f"/api/v1/football/matches/{match_id}/details").json()
    assert body["available"] is False
    assert body["reason"] == reason
    assert body["events"] == [] and body["lineups"] is None


def test_not_configured(setup):
    client, svc, hl = setup
    hl.configured = False
    assert client.get("/api/v1/football/matches/1/details").json()["reason"] == "not_configured"
    svc.hl = None
    assert client.get("/api/v1/football/matches/1/details").json()["reason"] == "not_configured"


def test_daily_limit(setup):
    client, _, hl = setup
    hl.responses["matches"] = ProviderRateLimited()
    assert client.get("/api/v1/football/matches/1/details").json()["reason"] == "daily_limit"


def test_missing_lineups_still_shows_events(setup):
    client, _, hl = setup
    del hl.responses["lineups/999"]  # FakeProvider raises ProviderNotFound
    body = client.get("/api/v1/football/matches/1/details").json()
    assert body["available"] is True
    assert body["lineups"] is None and len(body["events"]) == 7


def test_swapped_orientation_flips_sides():
    match = {
        "utc_date": KICKOFF,
        "home_team": {"name": "Villarreal CF", "short_name": "Villarreal"},
        "away_team": {"name": "FC Barcelona", "short_name": "Barça"},
    }
    found = find_highlightly_match(match, HL_MATCHES["data"])
    assert found is not None
    hl_match, swapped = found
    assert hl_match["id"] == 999 and swapped is True
    events = normalize_events([ev(HL_HOME, "10", "Goal", "Lewandowski")], HL_HOME, swapped)
    assert events[0]["side"] == "away"
    lineups = normalize_lineups(HL_LINEUPS, swapped)
    assert lineups["home"]["formation"] == "4-4-2"


def test_kickoff_must_be_close():
    match = {
        "utc_date": "2026-11-22T20:00:00Z",
        "home_team": {"name": "FC Barcelona", "short_name": "Barça"},
        "away_team": {"name": "Villarreal CF", "short_name": "Villarreal"},
    }
    assert find_highlightly_match(match, HL_MATCHES["data"][1:]) is None


def test_provider_stops_at_daily_reserve(monkeypatch):
    monkeypatch.setenv("HIGHLIGHTLY_DAILY_RESERVE", "5")
    hits = []

    def handler(request):
        hits.append(request)
        assert request.headers["x-rapidapi-key"] == "k"
        return httpx.Response(200, json=[], headers={"x-ratelimit-requests-remaining": "5", "x-ratelimit-requests-limit": "100"})

    async def run():
        hl = HighlightlyProvider(api_key="k", transport=httpx.MockTransport(handler))
        assert await hl.get("events/1") == []
        assert hl.remaining == 5 and hl.daily_limit == 100
        with pytest.raises(ProviderRateLimited):
            await hl.get("events/2")
        await hl.aclose()

    asyncio.run(run())
    assert len(hits) == 1
