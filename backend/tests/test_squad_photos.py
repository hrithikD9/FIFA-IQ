import asyncio

from app.services.api_cache import ApiCache
from app.services.football import FootballService, match_squad_photo, pick_tsdb_team, tsdb_team_queries
from app.services.providers import ProviderRateLimited
from tests.test_football_api import FD_RESPONSES, TSDB_RESPONSES, FakeProvider


def test_team_queries_strip_club_affixes():
    assert tsdb_team_queries({"name": "FC Barcelona", "short_name": "Barça"}) == ["Barcelona", "FC Barcelona", "Barça"]
    assert tsdb_team_queries({"name": "Arsenal FC", "short_name": "Arsenal"}) == ["Arsenal", "Arsenal FC"]


def test_pick_tsdb_team_needs_a_matching_football_club():
    team = {"name": "Arsenal FC", "short_name": "Arsenal"}
    rugby = {"strTeam": "Arsenal", "strSport": "Rugby", "idTeam": "1"}
    other = {"strTeam": "Tunari", "strSport": "Soccer", "strTeamAlternate": "CS Arsenal Tunari", "idTeam": "2"}
    right = {"strTeam": "Arsenal", "strSport": "Soccer", "strTeamAlternate": "Arsenal Football Club, AFC", "idTeam": "3"}
    assert pick_tsdb_team([rugby, other], team) is None
    assert pick_tsdb_team([rugby, other, right], team)["idTeam"] == "3"
    alternate = {"strTeam": "Barcelona", "strSport": "Soccer", "strTeamAlternate": "FC Barcelona", "idTeam": "4"}
    assert pick_tsdb_team([alternate], {"name": "FC Barcelona", "short_name": "Barça"})["idTeam"] == "4"


ROSTER = [
    {"strPlayer": "Alejandro Balde", "dateBorn": "2003-03-18", "strCutout": "balde.png"},  # birth month differs between sources
    {"strPlayer": "Fermín", "dateBorn": "2003-05-11", "strThumb": "fermin.png"},
    {"strPlayer": "Eric García", "dateBorn": "2001-01-09", "strCutout": "eric.png"},
    {"strPlayer": "Gabriel Jesus", "dateBorn": "1997-04-03", "strCutout": None},
]


def test_match_squad_photo_handles_name_and_date_differences():
    assert match_squad_photo({"name": "Eric García", "date_of_birth": "2001-01-09"}, ROSTER) == "eric.png"
    assert match_squad_photo({"name": "Fermín López", "date_of_birth": "2003-05-11"}, ROSTER) == "fermin.png"
    assert match_squad_photo({"name": "Álex Balde", "date_of_birth": "2003-10-18"}, ROSTER) == "balde.png"
    assert match_squad_photo({"name": "Gabriel Jesus", "date_of_birth": "1997-04-03"}, ROSTER) is None  # no photo
    assert match_squad_photo({"name": "Eric Bailly", "date_of_birth": "1994-04-12"}, ROSTER) is None  # first name only, other year


def make_service(tsdb_responses):
    return FootballService(cache=ApiCache(), fd=FakeProvider("football-data.org", dict(FD_RESPONSES)), tsdb=FakeProvider("thesportsdb", tsdb_responses))


def test_squad_photos_uses_roster_then_name_search():
    svc = make_service({
        **TSDB_RESPONSES,
        "searchteams.php": {"teams": [{"strTeam": "Barcelona", "strSport": "Soccer", "strTeamAlternate": "FC Barcelona", "idTeam": "133739"}]},
        "lookup_all_players.php": {"player": [{"strPlayer": "Dominik Livaković", "dateBorn": "1995-01-09", "strCutout": "liva.png"}]},
    })
    result = asyncio.run(svc.squad_photos(81))
    assert result == {"photos": {"3548": "liva.png", "37428": "https://photo.png"}, "pending": 0}
    searched = [params["p"] for path, params in svc.tsdb.calls if path == "searchplayers.php"]
    assert searched == ["Raphinha"]  # Livaković came from the roster

    asyncio.run(svc.squad_photos(81))  # second call is served from the cache
    assert len([c for c in svc.tsdb.calls if c[0] == "searchplayers.php"]) == 1


def test_squad_photos_reports_pending_when_rate_limited():
    svc = make_service({"searchteams.php": {"teams": []}, "searchplayers.php": ProviderRateLimited()})
    assert asyncio.run(svc.squad_photos(81)) == {"photos": {}, "pending": 2}
