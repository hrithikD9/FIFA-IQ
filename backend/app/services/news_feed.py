"""Where the news comes from: each source's feed is loaded and read here, and nothing else about it is known elsewhere.

ESPN allows its feed on other sites under these terms (https://www.espn.com/espn/news/story?id=3437834): only what is in the feed, unchanged,
with ESPN named and the feed's own link to the article, and no advertising in it. So a text is never shortened or repaired: one that can't be
shown as it is, is left out.

The times in ESPN's feed are labelled "EST", but some of its regional editions give the time of their own region under that label (seen from
South Asia on 1 January 2027: 19 of 30 headlines lay hours in the future). Which edition a server gets depends on where it is. So the label counts
unless several headlines would be in the future: then the first of ESPN's regions where that isn't so.

These times are not when an article was published. ESPN seems to write the time again when it puts its feed in order: on 31 December 2026 about ten
headlines had almost the same second, one of them more than 6 hours after its article came out. So a headline's time only counts when it is new
to us (news.py).

Another source needs its own entry in SOURCES, with a function that reads its answer.
"""

from __future__ import annotations

import asyncio
import hashlib
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from typing import Callable
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
from starlette.concurrency import run_in_threadpool

from app.core import outbound

TIMEOUT = 20  # seconds for the whole answer
MOST_BYTES = 1_000_000  # ESPN's feed has about 20,000
MOST_ITEMS = 200
MOST_TITLE, MOST_SUMMARY = 300, 1500  # longer ones aren't a headline or a summary
CLOCKS = timedelta(minutes=10)  # so far ahead their clock may be
SEVERAL = 3  # headlines in the future: then it isn't one wrong time but a wrong label
REGIONS = ("Europe/London", "Europe/Paris", "Africa/Johannesburg", "Asia/Kolkata", "Asia/Singapore", "Australia/Sydney", "Pacific/Auckland")  # from west to east
_CODE = {"script", "style", "iframe", "object", "embed", "svg", "math", "form", "template", "noscript"}
_UNSEEN = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]")


class FeedError(Exception):
    """The feed can't be used; the text is for /admin."""


@dataclass(frozen=True)
class Headline:
    id: str
    source: str
    title: str
    summary: str | None
    url: str
    at: datetime  # the time in the feed; see above


@dataclass(frozen=True)
class Feed:
    headlines: list[Headline]  # in the feed's order
    left_out: int = 0  # how many can't be shown
    zone: str | None = None  # the time zone its times are in, if it isn't the one they are labelled with


@dataclass(frozen=True)
class Source:
    name: str  # as it stands at every headline
    url: str
    site: str  # links lead to this domain only
    read: Callable[["Source", bytes, str | None], Feed]  # its answer, and the zone of the answer before


class _Text(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.code = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.code = self.code or tag in _CODE

    def handle_data(self, data: str) -> None:
        self.parts.append(data)


def plain(text: str | None) -> str | None:
    """The words without markup. None if there are none, or if there is code among them."""
    reader = _Text()
    reader.feed(text or "")
    reader.close()
    words = " ".join("".join(reader.parts).split())
    return None if reader.code or not words or _UNSEEN.search(words) else words


def own_link(url: str, site: str) -> bool:
    """https, and on the source's own site."""
    if not url.startswith("https://") or not url.isascii() or re.search(r"[\s\\<>\"']", url):
        return False
    try:
        parts = urlsplit(url)
        host, port = parts.hostname or "", parts.port
    except ValueError:
        return False
    return (host == site or host.endswith(f".{site}")) and port is None and "@" not in parts.netloc


def _when(text: str | None) -> datetime | None:
    """With the time zone it is labelled with, or UTC."""
    try:
        at = parsedate_to_datetime(text or "")
    except ValueError:
        return None
    return at if at.tzinfo else at.replace(tzinfo=timezone.utc)


def _region(times: list[datetime], now: datetime, before: str | None) -> str | None:
    """The zone these times are really in; None: as labelled. One that was needed before stays: at night there may be nothing new to tell by."""

    def ahead(zone: str | None) -> int:
        return sum((at.replace(tzinfo=ZoneInfo(zone)) if zone else at) > now + CLOCKS for at in times)

    if not before and ahead(None) < SEVERAL:
        return None
    possible = REGIONS[REGIONS.index(before) if before else 0 :]
    return next((zone for zone in possible if ahead(zone) < SEVERAL), None)


def read_rss(source: Source, body: bytes, zone: str | None = None) -> Feed:
    try:
        text = body.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise FeedError("The answer wasn’t a feed.") from exc
    # Entities can only be declared in a doctype. A feed needs neither.
    if re.search(r"<!\s*(?:doctype|entity)", text, re.IGNORECASE):
        raise FeedError("The answer wasn’t a feed.")
    try:
        root = ET.fromstring(text)
    except (ET.ParseError, ValueError) as exc:
        raise FeedError("The answer wasn’t a feed.") from exc
    if root.tag != "rss" or root.find("channel") is None:
        raise FeedError("The answer wasn’t a feed.")
    now, found, left_out = datetime.now(timezone.utc), {}, 0
    items = [(item, _when(item.findtext("pubDate"))) for item in root.findall("./channel/item")[:MOST_ITEMS]]
    zone = _region([at for _, at in items if at], now, zone)
    for item, at in items:
        title, url = plain(item.findtext("title")), (item.findtext("link") or "").strip()
        if at and zone:
            at = at.replace(tzinfo=ZoneInfo(zone))
        if not title or len(title) > MOST_TITLE or not own_link(url, source.site) or at is None or at > now + CLOCKS:
            left_out += 1
            continue
        summary = plain(item.findtext("description"))
        key = hashlib.sha256(f"{source.name} {url}".encode()).hexdigest()[:16]
        at = min(at.astimezone(timezone.utc), now, *([found[key].at] if key in found else []))  # the same link twice: the earlier time
        found[key] = Headline(key, source.name, title, summary if summary and len(summary) <= MOST_SUMMARY else None, url, at)
    return Feed(list(found.values()), left_out, zone)


ESPN = Source("ESPN", "https://www.espn.com/espn/rss/soccer/news", "espn.com", read_rss)
SOURCES = (ESPN,)


async def load(source: Source, zone: str | None = None, transport: httpx.AsyncBaseTransport | None = None) -> Feed:
    """`zone`: of its answer before. Raises FeedError."""
    # "identity": a small compressed answer can't become a huge one. Redirects aren't followed.
    headers = {"User-Agent": "FIFA-IQ/1.0", "Accept-Encoding": "identity"}
    body = bytearray()
    try:
        async with asyncio.timeout(TIMEOUT):
            async with httpx.AsyncClient(transport=transport, timeout=TIMEOUT, headers=headers, event_hooks=outbound.async_hooks(source.name)) as client:
                async with client.stream("GET", source.url) as response:
                    if response.status_code != 200:
                        raise FeedError(f"It answered with an error ({response.status_code}).")
                    if response.headers.get("Content-Encoding", "identity") != "identity":
                        raise FeedError("The answer wasn’t a feed.")
                    async for chunk in response.aiter_bytes():
                        body += chunk
                        if len(body) > MOST_BYTES:
                            raise FeedError("The answer was too big.")
    except (httpx.HTTPError, httpx.InvalidURL, TimeoutError) as exc:
        raise FeedError("It didn’t answer.") from exc
    return await run_in_threadpool(source.read, source, bytes(body), zone)
