"""An answer in the form of ESPN's feed. Every headline, summary, person and link in it is made up: nothing here was ever published."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import httpx

BARCA, REAL, ATLETI, CITY, UNITED, BAYERN, INTER, NICE = 81, 86, 78, 65, 66, 5, 108, 522
CLUBS = [
    {"id": BARCA, "name": "FC Barcelona", "short_name": "Barça", "league": "La Liga"},
    {"id": REAL, "name": "Real Madrid CF", "short_name": "Real Madrid", "league": "La Liga"},
    {"id": ATLETI, "name": "Club Atlético de Madrid", "short_name": "Atleti", "league": "La Liga"},
    {"id": CITY, "name": "Manchester City FC", "short_name": "Man City", "league": "Premier League"},
    {"id": UNITED, "name": "Manchester United FC", "short_name": "Man United", "league": "Premier League"},
    {"id": BAYERN, "name": "FC Bayern München", "short_name": "Bayern", "league": "Bundesliga"},
    {"id": INTER, "name": "FC Internazionale Milano", "short_name": "Inter", "league": "Serie A"},
    {"id": NICE, "name": "OGC Nice", "short_name": "Nice", "league": "Ligue 1"},
    {"id": 760, "name": "Spain", "short_name": "Spain", "league": "International"},
]
PLAYERS = ["Teo Marlasca", "Iker Zubeldain", "Rafa Oltrán", "Luis Oltrán", "Jonas Stones", "Vidalito"]


def link(n: int | str) -> str:
    return f"https://www.espn.com/football/story/_/id/{n}/made-up"


def hours_ago(hours: float) -> datetime:
    return datetime.now(timezone.utc) - timedelta(hours=hours)


def item(title: str, hours: float = 1, summary: str = "", url: str | None = None, zone: str = "America/New_York") -> str:
    """`zone`: where the time is from. The label is always EST, as in the real feed."""
    at = hours_ago(hours).astimezone(ZoneInfo(zone) if zone != "America/New_York" else timezone(timedelta(hours=-5)))
    return (
        f"<item><title><![CDATA[{title}]]></title><description><![CDATA[{summary}]]></description><dc:creator><![CDATA[Made Up]]></dc:creator>"
        f"<link><![CDATA[{url or link(abs(hash((title, hours))))}]]></link><pubDate>{at:%a, %-d %b %Y %H:%M:%S} EST</pubDate><guid isPermaLink=\"false\">1</guid></item>"
    )


def feed(*items: str) -> bytes:
    return (
        '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title><![CDATA[Made up - FOOTBALL]]></title>'
        f"<link>https://www.espn.com</link><ttl>30</ttl>{''.join(items)}</channel></rss>"
    ).encode()


class PretendEspn:
    """What it answers can be changed: bytes, a status, or an exception."""

    def __init__(self, *items: str) -> None:
        self.answer: bytes | int | Exception = feed(*items)
        self.headers: dict[str, str] = {}
        self.asked: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request)
        if isinstance(self.answer, Exception):
            raise self.answer
        if isinstance(self.answer, int):
            return httpx.Response(self.answer, headers=self.headers, content=b"")
        return httpx.Response(200, headers={"Content-Type": "text/xml;charset=UTF-8", **self.headers}, content=self.answer)

    @property
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self)


def football(clubs: list[dict] = CLUBS, players: list[str] = PLAYERS) -> SimpleNamespace:
    async def catalog():
        return list(clubs)

    async def champions_league():
        return []

    async def index():
        return [{"name": name} for name in players]

    return SimpleNamespace(onboarding_catalog=catalog, champions_league_clubs=champions_league, player_index=index)
