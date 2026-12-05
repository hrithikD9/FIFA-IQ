"""Player index: search by name, and linking lineups to football-data players."""

import asyncio

from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.services.api_cache import ApiCache
from app.services.football import FootballService, get_football_service
from app.services.player_index import build_index, find_in_squad, link_lineups, search_index
from app.services.providers import ProviderRateLimited
from tests.test_football_api import FakeProvider

BARCA = {"id": 81, "name": "FC Barcelona", "shortName": "Barça", "tla": "FCB", "crest": "https://c/81.png"}
MADRID = {"id": 86, "name": "Real Madrid CF", "shortName": "Real Madrid", "tla": "RMA", "crest": "https://c/86.png"}
LILLE = {"id": 521, "name": "Lille OSC", "shortName": "Lille", "tla": "LIL", "crest": "https://c/521.png"}
FRANCE = {"id": 773, "name": "France", "shortName": "France", "tla": "FRA", "crest": "https://c/773.svg"}
SPAIN = {"id": 760, "name": "Spain", "shortName": "Spain", "tla": "ESP", "crest": "https://c/760.svg"}


def player(pid, name, nationality="Spain", position="Midfield", dob="2002-11-25"):
    return {"id": pid, "name": name, "position": position, "nationality": nationality, "dateOfBirth": dob}


PEDRI = player(1, "Pedri")
GAVI = player(2, "Pablo Gavira", dob="2004-08-05")
KYLIAN = player(3, "Kylian Mbappé", "France", "Offence", "1998-12-20")
ETHAN = player(4, "Ethan Mbappé", "France", "Midfield", "2006-12-29")
PAU = player(5, "Pau Cubarsí", position="Defence", dob="2007-01-22")
PAU_V = player(6, "Pau Víctor", position="Offence", dob="2001-11-26")

PAYLOADS = {
    "PD": {"teams": [{**BARCA, "squad": [PEDRI, GAVI, PAU, PAU_V]}, {**MADRID, "squad": [KYLIAN]}]},
    "FL1": {"teams": [{**LILLE, "squad": [ETHAN]}]},
    "CL": {"teams": [{**BARCA, "squad": [PEDRI]}]},  # same player again: listed once
    "WC": {"teams": [{**SPAIN, "squad": [PEDRI, GAVI]}, {**FRANCE, "squad": [KYLIAN]}]},
}


def names(results):
    return [p["name"] for p in results]


def test_index_merges_club_and_national_team():
    index = build_index(PAYLOADS)
    assert len(index) == 6
    pedri = next(p for p in index if p["id"] == 1)
    assert pedri["club"]["short_name"] == "Barça" and pedri["national_team"]["name"] == "Spain"
    assert next(p for p in index if p["id"] == 4)["national_team"] is None


def test_search_ranks_famous_players_first():
    index = build_index(PAYLOADS)
    assert names(search_index(index, "mbappe")) == ["Kylian Mbappé", "Ethan Mbappé"]  # the international first
    assert names(search_index(index, "MBAPPÉ", 1)) == ["Kylian Mbappé"]
    assert names(search_index(index, "pedri")) == ["Pedri"]
    assert names(search_index(index, "gav")) == ["Pablo Gavira"]
    assert names(search_index(index, "kyl mba")) == ["Kylian Mbappé"]  # word prefixes
    assert search_index(index, "  ") == []
    public = search_index(index, "pedri")[0]
    assert not any(k.startswith("_") for k in public)


def test_lineup_names_link_to_squad_players():
    index = build_index(PAYLOADS)
    barca = [p for p in index if (p["club"] or {}).get("id") == 81]
    assert find_in_squad("Gavi", barca)["id"] == 2  # "Gavi" starts "Gavira"
    assert find_in_squad("Lionel Messi", barca) is None
    # "J. David" fits Jonathan David and Dávid Hancko by name; the initial decides.
    squad = build_index({"PD": {"teams": [{**MADRID, "squad": [player(7, "Jonathan David"), player(8, "Dávid Hancko")]}]}})
    assert find_in_squad("J. David", squad)["id"] == 7
    atleti = build_index({"PD": {"teams": [{**MADRID, "squad": [player(9, "Daniel Martínez"), player(10, "Carlos Martin")]}]}})
    assert find_in_squad("Dani Martínez", atleti)["id"] == 9
    assert find_in_squad("Pablo Páez Gavira", barca)["id"] == 2
    assert find_in_squad("Pedri", barca)["id"] == 1
    assert find_in_squad("Pau Cubarsi", barca)["id"] == 5  # not Pau Víctor
    lineups = {"home": {"starting": [[{"id": 900, "name": "Pedri"}], [{"id": 901, "name": "Someone Else"}]], "substitutes": [{"id": 902, "name": "Pau Víctor"}]}, "away": None}
    link_lineups(lineups, {"home": barca})
    starting = lineups["home"]["starting"]
    assert starting[0][0]["player_id"] == 1 and starting[0][0]["date_of_birth"] == "2002-11-25"
    assert "player_id" not in starting[1][0]
    assert lineups["home"]["substitutes"][0]["player_id"] == 6


def test_fix_text_repairs_wrongly_decoded_names():
    from app.services.match_details import fix_text

    assert fix_text("Dani Mart\u00c3\u00adnez") == "Dani Martínez"
    assert fix_text("M\u00c3\u00bcller") == "Müller"
    assert fix_text("Pedri") == "Pedri" and fix_text(None) is None
    assert fix_text("Ã alone") == "Ã alone"  # not repairable: unchanged


class CompetitionTeams(FakeProvider):
    def __init__(self, payloads, fail=()):
        super().__init__("football-data.org", {})
        self.payloads, self.fail = payloads, set(fail)

    async def get(self, path, params=None):
        self.calls.append((path, params))
        code = path.split("/")[1]
        if code in self.fail:
            raise ProviderRateLimited()
        return self.payloads.get(code, {"teams": []})


def test_service_builds_the_index_once_and_tolerates_failures():
    fd = CompetitionTeams(PAYLOADS, fail={"EC"})
    svc = FootballService(cache=ApiCache(), fd=fd, tsdb=FakeProvider("thesportsdb", {}))
    first = asyncio.run(svc.search_players("pedri"))
    assert names(first["players"]) == ["Pedri"] and first["indexed"] == 6
    calls = len(fd.calls)
    asyncio.run(svc.search_players("mbappe"))
    assert len(fd.calls) == calls  # memoised (a partial index is kept for a few minutes)


def test_search_endpoint():
    svc = FootballService(cache=ApiCache(), fd=CompetitionTeams(PAYLOADS), tsdb=FakeProvider("thesportsdb", {}))
    app.dependency_overrides[get_current_user] = lambda: {"id": "user-1", "app_metadata": {}}
    app.dependency_overrides[get_football_service] = lambda: svc
    try:
        client = TestClient(app)
        body = client.get("/api/v1/football/players/search", params={"q": "mbap", "limit": 1}).json()
        assert names(body["players"]) == ["Kylian Mbappé"]
        assert body["players"][0]["club"]["id"] == 86 and body["players"][0]["national_team"]["id"] == 773
        assert client.get("/api/v1/football/players/search", params={"q": "m"}).status_code == 422
    finally:
        app.dependency_overrides.clear()
