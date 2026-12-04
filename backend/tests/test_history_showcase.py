"""Football history showcase (milestones, balls, stadiums, further reading)."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import history_showcase as hs
from app.services.api_cache import ApiCache
from app.services.football import FootballService, get_football_service
from app.services.providers import ProviderError
from tests.test_football_api import FakeProvider

COMMONS = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a4/Maracana_2022.jpg/960px-Maracana_2022.jpg?utm_source=x"
NON_FREE = "https://upload.wikimedia.org/wikipedia/en/thumb/1/17/Emblem.svg/960px-Emblem.svg.png"


def wiki_body(requested):
    """A Wikipedia query response: one redirect, one non-free image, one missing page."""
    pages = []
    for t in requested:
        if t == "Maracanã Stadium":
            continue  # reached through the redirect below
        if t == "Pelé":
            pages.append({"title": t, "missing": True})
            continue
        page = {"title": t, "fullurl": f"https://en.wikipedia.org/wiki/{t.replace(' ', '_')}", "extract": f"About {t}."}
        if t == "2026 FIFA World Cup":
            page["thumbnail"] = {"source": NON_FREE, "width": 960, "height": 600}
        pages.append(page)
    if "Maracanã Stadium" in requested:
        pages.append({"title": "Estádio do Maracanã", "fullurl": "https://en.wikipedia.org/wiki/Maracana",
                      "thumbnail": {"source": COMMONS, "width": 960, "height": 640}})  # fmt: skip
    return {"query": {"redirects": [{"from": "Maracanã Stadium", "to": "Estádio do Maracanã"}], "pages": pages}}


@pytest.fixture
def client(monkeypatch):
    calls = []

    async def fake_fetch(titles):
        calls.append(titles)
        out = {}
        for i in range(0, len(titles), hs.BATCH):
            chunk = titles[i : i + hs.BATCH]
            out.update(hs.parse_batch(wiki_body(chunk), chunk))
        return out

    monkeypatch.setattr(hs, "fetch_wikipedia", fake_fetch)
    svc = FootballService(cache=ApiCache(), fd=FakeProvider("fd", {}), tsdb=FakeProvider("tsdb", {}))
    app.dependency_overrides[get_football_service] = lambda: svc
    yield TestClient(app), calls, monkeypatch
    app.dependency_overrides.clear()


def test_showcase_is_public_with_free_pictures_only(client):
    c, calls, _ = client
    resp = c.get("/api/v1/history/showcase")  # no sign-in
    assert resp.status_code == 200
    body = resp.json()
    assert [m["year"] for m in body["milestones"]] == sorted(m["year"] for m in body["milestones"])
    assert len(body["balls"]) == 11 and len(body["stadiums"]) == 8 and len(body["articles"]) == 6

    maracana = next(s for s in body["stadiums"] if s["name"] == "Maracanã")
    assert maracana["image"] == {
        "src": COMMONS.split("?")[0],  # tracking parameters dropped
        "width": 960,
        "height": 640,
        "credit_url": "https://commons.wikimedia.org/wiki/File:Maracana_2022.jpg",
    }
    assert maracana["wiki_url"] == "https://en.wikipedia.org/wiki/Maracana"

    # The 2026 milestone takes its picture from the MetLife page; the non-free emblem is never used.
    wc2026 = next(m for m in body["milestones"] if m["year"] == 2026)
    assert wc2026["image"] is None  # MetLife has no picture in this fake response
    assert "wiki" not in wc2026 and "image_wiki" not in wc2026

    pele = next(m for m in body["milestones"] if m["year"] == 1958)
    assert pele["wiki_url"] == "https://en.wikipedia.org/wiki/Pelé" and pele["image"] is None
    assert body["articles"][0]["extract"] == "About History of association football."
    assert body["images_ready"] is True


def test_wikipedia_is_called_once_and_cached(client):
    c, calls, _ = client
    c.get("/api/v1/history/showcase")
    c.get("/api/v1/history/showcase")
    assert len(calls) == 1


def test_page_works_without_wikipedia(client):
    c, _, monkeypatch = client

    async def down(titles):
        raise ProviderError()

    monkeypatch.setattr(hs, "fetch_wikipedia", down)
    body = c.get("/api/v1/history/showcase").json()
    assert body["images_ready"] is False
    assert all(m["image"] is None for m in body["milestones"])
    assert body["articles"][0]["url"] == "https://en.wikipedia.org/wiki/History_of_association_football"


def test_titles_fit_three_batches():
    assert len(hs.wiki_titles()) <= 3 * hs.BATCH
