"""Player photos: per-player cache, TheSportsDB, then Wikipedia."""

import asyncio

from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.services import player_photos as pp
from app.services.api_cache import ApiCache
from app.services.football import FootballService, get_football_service, photo_cache_key
from app.services.providers import ProviderError, ProviderRateLimited
from tests.test_football_api import FD_RESPONSES, FakeProvider

COMMONS = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Pedri.jpg/330px-Pedri.jpg"


# -- Wikipedia matching ----------------------------------------------------------


def test_is_match_needs_a_footballer_born_in_the_right_year():
    assert pp.is_match({"description": "Spanish footballer (born 2002)"}, "2002")
    assert pp.is_match({"description": "Spanish footballer (born 2002)"}, None)
    assert pp.is_match({"description": "American soccer player"}, "1990")  # no year to compare
    assert not pp.is_match({"description": "Spanish footballer (born 1960)"}, "2002")
    assert not pp.is_match({"description": "Topics referred to by the same term"}, "2002")
    assert not pp.is_match({"missing": True}, None)
    assert not pp.is_match(None, None)
    # Positions count as football; other sports do not, even with "football" or "forward" in them.
    assert pp.is_match({"description": "Croatian goalkeeper (born 1995)"}, "1995")
    assert not pp.is_match({"description": "American football player (born 1997)"}, "1997")
    assert not pp.is_match({"description": "American basketball forward (born 2002)"}, "2002")
    # Search results must state the right birth year.
    assert pp.is_match({"description": "Spanish footballer (born 2004)"}, "2004", strict_year=True)
    assert not pp.is_match({"description": "Spanish footballer"}, "2004", strict_year=True)
    assert not pp.is_match({"description": "Spanish footballer (born 2004)"}, None, strict_year=True)


def test_page_photo_keeps_only_free_commons_files():
    assert pp.page_photo({"thumbnail": {"source": COMMONS + "?utm=1"}}) == COMMONS
    assert pp.page_photo({"thumbnail": {"source": "https://upload.wikimedia.org/wikipedia/en/x.png"}}) is None
    assert pp.page_photo({}) is None


def test_parse_pages_follows_normalisation_and_redirects():
    body = {
        "query": {
            "normalized": [{"from": "vinicius Junior", "to": "Vinicius Junior"}],
            "redirects": [{"from": "Vinicius Junior", "to": "Vinícius Júnior"}],
            "pages": [{"title": "Vinícius Júnior", "description": "Brazilian footballer (born 2000)"}],
        }
    }
    assert pp.parse_pages(body, ["vinicius Junior", "Nobody"]) == {
        "vinicius Junior": {"title": "Vinícius Júnior", "description": "Brazilian footballer (born 2000)"}
    }


def test_wikipedia_photos_retries_ambiguous_names(monkeypatch):
    pages = {
        "Pedri": {"description": "Spanish footballer (born 2002)", "thumbnail": {"source": COMMONS}},
        "Gerard Martín": {"description": "Topics referred to by the same term"},
        "Gerard Martín (footballer)": {"description": "Spanish footballer (born 1993)", "thumbnail": {"source": COMMONS + "?old"}},
        "Gerard Martín (footballer, born 2002)": {"description": "Spanish footballer (born 2002)", "thumbnail": {"source": COMMONS.replace("Pedri", "Gerard")}},
        "Joe Nobody": {"missing": True},
    }  # fmt: skip
    requests = []

    async def fake_fetch(titles):
        requests.append(titles)
        return {t: pages[t] for t in titles if t in pages}

    monkeypatch.setattr(pp, "fetch_pages", fake_fetch)
    players = [
        {"key": "1", "name": "Pedri", "date_of_birth": "2002-11-25"},
        {"key": "2", "name": "Gerard Martín", "date_of_birth": "2002-02-26"},
        {"key": "3", "name": "Joe Nobody"},
    ]
    found = asyncio.run(pp.wikipedia_photos(players))
    assert found == {"1": COMMONS, "2": COMMONS.replace("Pedri", "Gerard"), "3": None}
    assert len(requests) == 2  # one batch, one retry batch


def test_search_is_the_last_resort_and_stops_on_errors(monkeypatch):
    async def fake_fetch(titles):
        return {}  # no page under the provider's spelling

    searched = []

    async def fake_search(client, player):
        searched.append(player["name"])
        if player["name"] == "Down":
            raise pp.httpx.HTTPError("429")
        return {"description": "Spanish footballer (born 2004)", "thumbnail": {"source": COMMONS}}

    monkeypatch.setattr(pp, "fetch_pages", fake_fetch)
    monkeypatch.setattr(pp, "search_page", fake_search)
    players = [
        {"key": "1", "name": "Pablo Gavira", "date_of_birth": "2004-08-05"},
        {"key": "2", "name": "No Birthday"},  # cannot be checked: never searched
        {"key": "3", "name": "Down", "date_of_birth": "2000-01-01"},
        {"key": "4", "name": "After Down", "date_of_birth": "2001-01-01"},
    ]
    found = asyncio.run(pp.wikipedia_photos(players))
    assert found == {"1": COMMONS, "2": None, "3": None, "4": None}
    assert searched == ["Pablo Gavira", "Down"]  # stopped after the failure


# -- the service ---------------------------------------------------------------


class NamedTsdb(FakeProvider):
    """TheSportsDB fake whose player search answers per name."""

    def __init__(self, by_name):
        super().__init__("thesportsdb", {})
        self.by_name = by_name

    async def get(self, path, params=None):
        self.calls.append((path, params))
        answer = self.by_name.get((params or {}).get("p"), {"player": []})
        if isinstance(answer, Exception):
            raise answer
        return answer


def tsdb_player(name, photo):
    return {"player": [{"strPlayer": name, "strSport": "Soccer", "strTeam": "Barcelona", "strCutout": photo}]}


def service(by_name):
    return FootballService(cache=ApiCache(), fd=FakeProvider("football-data.org", dict(FD_RESPONSES)), tsdb=NamedTsdb(by_name))


def fake_wiki(monkeypatch, photos, calls):
    async def wiki(players):
        calls.append([p["name"] for p in players])
        return {p["key"]: photos.get(p["name"]) for p in players}

    monkeypatch.setattr("app.services.football.wikipedia_photos", wiki)


def test_order_cache_then_wikipedia_then_thesportsdb(monkeypatch):
    wiki_calls = []
    fake_wiki(monkeypatch, {"Pedri": "wiki-pedri.jpg"}, wiki_calls)
    svc = service({"Raphinha": tsdb_player("Raphinha", "raphinha.png"), "Nobody": {"player": []}})
    players = [
        {"id": 1, "name": "Pedri", "team": "FC Barcelona"},
        {"id": 2, "name": "Raphinha", "team": "FC Barcelona"},
        {"id": 3, "name": "Nobody"},
        {"id": 1, "name": "Pedri"},  # duplicates are looked up once
    ]
    result = asyncio.run(svc.player_photos(players))
    assert result == {"photos": {"1": "wiki-pedri.jpg", "2": "raphinha.png"}, "pending": 0}
    assert wiki_calls == [["Pedri", "Raphinha", "Nobody"]]
    assert [c[1]["p"] for c in svc.tsdb.calls] == ["Raphinha", "Nobody"]  # only what Wikipedia lacked

    # Everything is now cached per player (including "no photo"): no more requests.
    again = asyncio.run(svc.player_photos(players))
    assert again == result
    assert len(wiki_calls) == 1 and len(svc.tsdb.calls) == 2


def test_a_cached_thesportsdb_search_beats_wikipedia(monkeypatch):
    wiki_calls = []
    fake_wiki(monkeypatch, {"Raphinha": "wiki.jpg"}, wiki_calls)
    svc = service({"Raphinha": tsdb_player("Raphinha", "cutout.png")})
    asyncio.run(svc._tsdb("searchplayers.php", {"p": "Raphinha"}))  # e.g. from the player page
    result = asyncio.run(svc.player_photos([{"id": 2, "name": "Raphinha", "team": "FC Barcelona"}]))
    assert result["photos"] == {"2": "cutout.png"}
    assert wiki_calls == []


def test_rate_limit_leaves_players_pending_and_uncached(monkeypatch):
    fake_wiki(monkeypatch, {}, [])
    svc = service({"Pedri": ProviderRateLimited(), "Gavi": ProviderRateLimited()})
    result = asyncio.run(svc.player_photos([{"id": 1, "name": "Pedri"}, {"id": 2, "name": "Gavi"}]))
    assert result == {"photos": {}, "pending": 2}
    assert asyncio.run(svc.cache.peek(photo_cache_key("1"))) is None  # try again later


def test_wikipedia_down_still_uses_thesportsdb(monkeypatch):
    async def down(players):
        raise ProviderError()

    monkeypatch.setattr("app.services.football.wikipedia_photos", down)
    svc = service({"Raphinha": tsdb_player("Raphinha", "raphinha.png"), "Nobody": {"player": []}})
    result = asyncio.run(svc.player_photos([{"id": 2, "name": "Raphinha"}, {"id": 3, "name": "Nobody"}]))
    assert result == {"photos": {"2": "raphinha.png"}, "pending": 0}
    # Wikipedia was not asked, so "no photo" is not remembered for Nobody.
    assert asyncio.run(svc.cache.peek(photo_cache_key("3"))) is None


def test_endpoint_validates_and_returns_photos(monkeypatch):
    fake_wiki(monkeypatch, {"Pedri": "wiki-pedri.jpg"}, [])
    svc = service({})
    app.dependency_overrides[get_current_user] = lambda: {"id": "user-1", "app_metadata": {}}
    app.dependency_overrides[get_football_service] = lambda: svc
    try:
        client = TestClient(app)
        resp = client.post("/api/v1/football/players/photos", json={"players": [{"id": 1, "name": "Pedri", "team": "FC Barcelona"}]})
        assert resp.status_code == 200 and resp.json() == {"photos": {"1": "wiki-pedri.jpg"}, "pending": 0}
        too_many = {"players": [{"id": i, "name": f"P{i}"} for i in range(1, 62)]}
        assert client.post("/api/v1/football/players/photos", json=too_many).status_code == 422
        assert client.post("/api/v1/football/players/photos", json={"players": [{"id": 0, "name": "X"}]}).status_code == 422
    finally:
        app.dependency_overrides.clear()
