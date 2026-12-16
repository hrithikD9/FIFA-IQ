"""GET /api/v1/legends and /api/v1/legends/{id}. The SQL behind them (filters, search, pagination
on real Postgres) is tested in tests/sql/test_legends.sql; here: what the API adds on top."""

import pytest
from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app
from app.services import legends
from app.services.api_cache import ApiCache
from app.services.football import FootballService, get_football_service
from tests.fake_supabase import FakeSupabase
from tests.test_memory import FakeProvider

CREDIT = {"author": "Bryan Berlin", "licence": "CC BY-SA 4.0", "licence_url": "https://creativecommons.org/licenses/by-sa/4.0",
          "source": "https://commons.wikimedia.org/wiki/File:M.jpg"}  # fmt: skip
MESSI = {
    "id": "Q615", "goat": True, "name": "Lionel Messi", "full_name": "Lionel Andrés Messi",
    "honours": [
        {"team": "Argentina", "competition": "FIFA World Cup", "season": "2022", "source": "https://en.wikipedia.org/wiki/2022_FIFA_World_Cup", "curated": True},
        {"team": "Argentina", "competition": "Invented Cup", "season": "2030", "source": None, "curated": True},
        {"team": "Argentina", "competition": "Unchecked Cup", "season": "2031", "source": "https://en.wikipedia.org/wiki/X", "curated": False},
    ],
    "awards": [{"name": "Ballon d'Or", "year": 2009, "source": "https://www.wikidata.org/wiki/Q615#P166"}, {"name": "Rumour", "year": 2030, "source": ""}],
    "comebacks": [],
    "clubs": [{"name": "FC Barcelona C", "first_team": False}, {"name": "FC Barcelona", "first_team": True},
              {"name": "Paris Saint-Germain FC", "first_team": True}, {"name": "Inter Miami CF", "first_team": True}],
    "bio": {"en": {"text": "Argentine footballer.", "url": "https://en.wikipedia.org/wiki/Lionel_Messi"}, "bn": {"text": "লিওনেল মেসি", "url": None}},
    "portrait": {"url": "https://upload.wikimedia.org/m.jpg", **CREDIT},
    "photos": [{"url": "https://upload.wikimedia.org/a.jpg", **CREDIT}, {"url": "https://upload.wikimedia.org/b.jpg", **CREDIT, "author": None}],
}  # fmt: skip


def page_of(params):
    items = [{"id": f"Q{n}", "name": f"Legend {n}", "portrait": None} for n in range(1, 13)]
    items[0]["portrait"] = {"url": "https://upload.wikimedia.org/x.jpg", **CREDIT}
    items[1]["portrait"] = {"url": "https://upload.wikimedia.org/y.jpg", **CREDIT, "licence": None}
    return {"page": params["p_page"], "page_size": params["p_page_size"], "total": 30, "items": items, "filters": {"decades": [1950]}}


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    fake.calls = []

    def record(name, fn):
        def run(tables, params):
            fake.calls.append((name, params))
            return fn(params)

        return run

    fake.functions["legends_page"] = record("legends_page", page_of)
    fake.functions["legend_detail"] = record("legend_detail", lambda p: MESSI if p["p_qid"] == "Q615" else None)
    monkeypatch.setattr(legends, "supabase", fake)
    fake.catalog = [
        {"name": "FC Barcelona", "league": "Primera Division", "logo_url": "https://crests.football-data.org/81.svg"},
        {"name": "Real Madrid CF", "league": "Primera Division", "logo_url": "https://crests.football-data.org/86.png"},
        {"name": "FC Internazionale Milano", "league": "Serie A", "logo_url": "https://crests.football-data.org/108.png"},
        {"name": "Argentina", "league": "International", "logo_url": None, "flag_url": "https://crests.football-data.org/762.png"},
    ]

    class Catalog:
        async def onboarding_catalog(self):
            if fake.catalog is None:
                raise RuntimeError("football-data down")
            return fake.catalog

    app.dependency_overrides[get_football_service] = lambda: Catalog()
    legends.cache.clear_memory()
    yield fake
    legends.cache.clear_memory()
    app.dependency_overrides.clear()


def test_list_passes_filters_search_and_page_to_the_database(db):
    client = TestClient(app)  # public: no sign-in
    r = client.get("/api/v1/legends", params={"era": 1970, "nation": "ar", "continent": "South America", "position": "Midfielder",
                                              "club": "Napoli", "q": "  Maradona ", "page": 2})  # fmt: skip
    assert r.status_code == 200
    assert db.calls == [("legends_page", {"p_era": 1970, "p_nation": "ar", "p_continent": "South America", "p_position": "Midfielder",
                                          "p_club": "Napoli", "p_q": "Maradona", "p_page": 2, "p_page_size": 12})]  # fmt: skip
    body = r.json()
    assert body["page"] == 2 and body["page_size"] == 12 and len(body["items"]) == 12 and body["has_more"] is True


def test_last_page_has_no_more(db):
    assert TestClient(app).get("/api/v1/legends", params={"page": 3}).json()["has_more"] is False  # 30 legends, 12 a page


def test_list_defaults_and_blank_search(db):
    TestClient(app).get("/api/v1/legends", params={"q": "   ", "nation": ""})
    assert db.calls[0][1] == {"p_era": None, "p_nation": None, "p_continent": None, "p_position": None, "p_club": None,
                              "p_q": None, "p_page": 1, "p_page_size": 12}  # fmt: skip


@pytest.mark.parametrize(
    "params", [{"era": 1975}, {"era": 1700}, {"position": "Striker"}, {"page": 0}, {"page": 101}, {"q": "x" * 81}, {"era": "sixties"}]
)
def test_bad_filters_are_refused(db, params):
    assert TestClient(app).get("/api/v1/legends", params=params).status_code == 422
    assert db.calls == []


def test_card_portrait_needs_a_full_credit(db):
    items = TestClient(app).get("/api/v1/legends").json()["items"]
    assert items[0]["portrait"]["author"] == "Bryan Berlin"
    assert items[1]["portrait"] is None  # no licence: initials instead


def test_answers_are_cached(db):
    client = TestClient(app)
    for _ in range(3):
        client.get("/api/v1/legends", params={"q": "pele"})
        client.get("/api/v1/legends/Q615")
    client.get("/api/v1/legends", params={"q": "pele", "page": 2})
    assert [c[0] for c in db.calls] == ["legends_page", "legend_detail", "legends_page"]
    assert legends.cache.memory_entries() == 3


def test_detail(db):
    r = TestClient(app).get("/api/v1/legends/Q615")
    assert r.status_code == 200 and r.json()["full_name"] == "Lionel Andrés Messi"


def test_club_crests_from_football_data_where_it_has_them(db):
    clubs = TestClient(app).get("/api/v1/legends/Q615").json()["clubs"]
    assert [(c["name"], c["crest"]) for c in clubs] == [
        ("FC Barcelona C", None), ("FC Barcelona", "https://crests.football-data.org/81.svg"), ("Paris Saint-Germain FC", None), ("Inter Miami CF", None)]  # fmt: skip
    db.catalog = None
    legends.cache.clear_memory()
    r = TestClient(app).get("/api/v1/legends/Q615")
    assert r.status_code == 200 and all(c["crest"] is None for c in r.json()["clubs"])  # no crests, page still loads


@pytest.mark.parametrize(
    "wikidata, football_data",
    [("Real Madrid Club de Fútbol", "Real Madrid CF"), ("Manchester United F.C.", "Manchester United FC"), ("Inter Milan", "FC Internazionale Milano"),
     ("FC Bayern Munich", "FC Bayern München"), ("Atlético Madrid", "Club Atlético de Madrid"), ("AC Milan", "AC Milan")],
)  # fmt: skip
def test_club_names_match_across_sources(wikidata, football_data):
    assert legends.club_key(wikidata) == legends.club_key(football_data)


@pytest.mark.parametrize("a, b", [("Barcelona SC", "FC Barcelona"), ("Racing Club", "Racing Club de Lens"), ("Inter Miami CF", "FC Internazionale Milano")])
def test_different_clubs_do_not_match(a, b):
    assert legends.club_key(a) != legends.club_key(b)


def test_honours_never_shown_without_a_source(db):
    body = TestClient(app).get("/api/v1/legends/Q615").json()
    assert [h["competition"] for h in body["honours"]] == ["FIFA World Cup"]  # no source, or not hand-checked: dropped
    assert [a["name"] for a in body["awards"]] == ["Ballon d'Or"]
    assert body["bio"]["en"]["url"] and body["bio"]["bn"] is None  # Wikipedia text only with its article
    assert body["portrait"]["author"] and len(body["photos"]) == 1  # photos only with author, licence and source


@pytest.mark.parametrize("legend_id", ["Q404", "Q0", "615", "q615", "Q615x", "Q" + "1" * 13])
def test_unknown_legend_is_404(db, legend_id):
    r = TestClient(app).get(f"/api/v1/legends/{legend_id}")
    assert r.status_code == 404 and r.json()["detail"] == "Legend not found"


def test_database_down_is_503_not_a_crash(db):
    db.fail = "connection refused"
    client = TestClient(app)
    assert client.get("/api/v1/legends").status_code == 503
    assert client.get("/api/v1/legends/Q615").status_code == 503


def test_database_calls_never_block_the_event_loop(db):
    client = TestClient(app)
    client.get("/api/v1/legends")
    client.get("/api/v1/legends/Q615")
    assert db.loop_calls == 0 and len(db.calls) == 2


def test_the_legends_cache_is_small_and_counted_in_health_memory(db):
    assert legends.cache._MAX_MEMORY_BYTES <= 2 * 2**20 and legends.cache._MAX_MEMORY_ENTRIES <= 300
    svc = FootballService(cache=ApiCache(), fd=FakeProvider("football-data.org", {}), tsdb=FakeProvider("thesportsdb", {}))
    app.dependency_overrides[get_football_service] = lambda: svc
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "app_metadata": {"role": "admin"}}
    try:
        client = TestClient(app)
        client.get("/api/v1/legends")
        client.get("/api/v1/legends/Q615")
        assert client.get("/health/memory").json()["cache_entries"] == 2
    finally:
        app.dependency_overrides.clear()
