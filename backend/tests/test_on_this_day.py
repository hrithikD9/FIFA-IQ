"""'On this day': memorable matches from the international results dataset."""

from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from app.services.on_this_day import describe, on_this_day

client = TestClient(app)
TODAY = date(2026, 12, 5)


def test_famous_dates_lead_with_the_famous_match():
    maracanazo = on_this_day(7, 16, TODAY)["matches"][0]
    assert (maracanazo["home"], maracanazo["away"], maracanazo["year"]) == ("Brazil", "Uruguay", 1950)
    assert "Upset" in maracanazo["tags"]
    assert maracanazo["summary"] == "Uruguay beat Brazil 2–1 at the 1950 FIFA World Cup, in Rio de Janeiro."

    first = on_this_day(11, 30, TODAY)["matches"][0]
    assert first["year"] == 1872 and first["tags"][0] == "First international"

    final = on_this_day(7, 13, TODAY)["matches"][0]
    assert final["tags"] == ["World Cup final"]
    assert final["summary"] == "Germany beat Argentina 1–0 in the 2014 FIFA World Cup final, in Rio de Janeiro."


def test_list_is_varied_and_counts_years_ago():
    body = on_this_day(6, 17, TODAY)
    assert body["date"] == "06-17" and body["total"] > 100
    editions = [(m["tournament"], m["year"]) for m in body["matches"] if m["tournament"] != "Friendly"]
    assert len(editions) == len(set(editions))  # one match per tournament edition
    assert all(m["years_ago"] == 2026 - m["year"] for m in body["matches"])


def test_only_matches_before_today():
    # On 14 July 2026 the 2026 World Cup match played that day is not "history" yet.
    body = on_this_day(7, 14, date(2026, 7, 14))
    assert all(m["year"] < 2026 for m in body["matches"])


def test_describe_draws_and_friendlies():
    m = {"home": "Scotland", "away": "England", "home_goals": 0, "away_goals": 0, "date": "1872-11-30",
         "tournament": "Friendly", "kind": "friendly", "final": False, "city": "Glasgow"}  # fmt: skip
    assert describe(m) == "Scotland and England drew 0–0 in a friendly, in Glasgow."


def test_endpoint_validates_the_date():
    ok = client.get("/api/v1/history/on-this-day", params={"date": "02-29"})
    assert ok.status_code == 200 and ok.json()["date"] == "02-29"
    assert client.get("/api/v1/history/on-this-day").status_code == 200
    for bad in ("13-01", "02-30", "7-16", "july"):
        assert client.get("/api/v1/history/on-this-day", params={"date": bad}).status_code == 422
