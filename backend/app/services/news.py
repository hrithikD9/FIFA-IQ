"""News: headlines of the last 7 days, loaded from the sources in news_feed.py about every 15 minutes, never because of a visitor.

The texts are only in this process's memory: not in the database, api_cache or a log, so they aren't in a backup either. After a restart there
is what the feed has then. Sorting them (news_sort.py) is plain code.

What is saved is in notifier_state, headlines by their id only and never with a text:
- `news` {on}: the switch on /admin, off at first.
- `news_hidden` {id: when}: the headlines an admin has hidden. Forgotten after 7 days, when the headline is too old to be shown.
- `news_seen` {source: {loaded, seen: {id: {at, unknown, gone}}}}: how old the headlines are. A feed's times can jump forward (news_feed.py), so
  the time of a headline is the earliest one it ever had, `at`. If it was new to us after more than 2 hours without a good load, it can be much
  older than that: `unknown`, and it is shown without an age. `loaded` is the last good load, `gone` when a headline that has left the feed was
  last in it; 7 days later its id is forgotten.

Visitors get finished answers from memory. They are made again when something has changed, and at least once a minute because of the ages.
"""

from __future__ import annotations

import asyncio
import gzip
import hashlib
import json
import logging
import time
from collections import OrderedDict
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterable

from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.database import supabase
from app.services import community, moderation, news_feed, news_sort, profiles, roles
from app.services.football import FEATURED_TEAM_ID, FootballService
from app.services.news_feed import FeedError, Headline
from app.services.news_sort import INJURIES, MATCH, TRANSFERS, Names

logger = logging.getLogger(__name__)

SWITCH, HIDDEN, SEEN = "news", "news_hidden", "news_seen"  # in notifier_state
KEPT = timedelta(days=7)
TRENDING = timedelta(hours=24)
GAP = timedelta(hours=2)  # after a longer one without a good load we can't know how old a new headline is
SAVE_LOADED = timedelta(minutes=30)  # the time of the last good load alone is saved this often, not at every load
START_DELAY = 30
EVERY = 15 * 60  # seconds between two loads
LOOK = 60  # the job looks this often whether something is due
NAMES_EVERY, NAMES_RETRY = 6 * 3600, EVERY  # the clubs and players we know
LEAST_BETWEEN = 60  # an admin's "Load now" after the last load
MOST_KEPT = 1000
TILE, PAGE, LATEST = 4, 20, 20
MOST_ANSWERS, ANSWER_AGE = 400, 60
BUSY_ROOMS = 20  # the rooms with the latest messages are counted
SHOW = {"all": None, "club": None, "transfers": TRANSFERS, "matches": MATCH, "injuries": INJURIES}


class TooSoon(Exception):
    """It was loaded less than a minute ago."""


class NoSuchHeadline(Exception):
    """It isn't there (any more)."""


@dataclass(frozen=True)
class Item:
    headline: Headline
    topic: str | None
    clubs: tuple[int, ...]
    names: tuple[str, ...]  # clubs and players in the headline, for "Trending now"
    dated: bool = True  # whether we know how old it is


@dataclass
class LastAnswer:
    """Of one source, for /admin."""

    at: str | None = None  # its last good answer,
    headlines: int = 0  # how many it had, and how many of them aren't shown: betting, or a text or link that can't be shown
    left_out: int = 0
    zone: str | None = None  # see news_feed.py: only if its times aren't in the zone they are labelled with
    problem: str | None = None  # why the last try failed


@dataclass(frozen=True)
class Answer:
    body: bytes
    small: bytes  # the same with gzip
    etag: str


@dataclass
class _Answers:
    version: int = 0
    made: OrderedDict[Any, tuple[float, Answer]] = field(default_factory=OrderedDict)


def _in_order(items: Iterable[Item]) -> list[Item]:
    """Newest first, then those whose age we don't know. Otherwise as they come: in the feed's order."""
    return sorted(items, key=lambda i: -i.headline.at.timestamp() if i.dated else 0)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _read(key: str) -> dict[str, Any]:
    rows = supabase.table("notifier_state").select("value").eq("key", key).limit(1).execute().data
    return (rows[0]["value"] if rows else None) or {}


def _write(key: str, value: dict[str, Any]) -> Any:
    return supabase.table("notifier_state").upsert({"key": key, "value": value}, on_conflict="key").execute().data


def _still_hidden(hidden: dict[str, str]) -> dict[str, str]:
    since = _now() - KEPT
    return {key: at for key, at in hidden.items() if datetime.fromisoformat(at) > since}


def _note(record: dict[str, Any], feed: list[Headline], had: list[Headline], now: datetime) -> dict[str, Any]:
    """What `news_seen` has about a source after a good load. The headlines without `unknown` are those whose age we know.
    `had`: those in memory. The same headline can come with a second link and a later time; then both have the earlier one."""
    before, old = record.get("loaded"), record.get("seen") or {}
    gap = before is None or now - datetime.fromisoformat(before) > GAP
    here = {h.id: h.at.isoformat() for h in feed}  # all in UTC, so the earlier text is the earlier time
    seen = {}
    for key, at in here.items():
        was = old.get(key) or {"at": at, **({"unknown": True} if gap else {})}
        seen[key] = {**{k: v for k, v in was.items() if k != "gone"}, "at": min(was["at"], at)}
    for key, was in old.items():
        if key not in here:
            seen[key] = was if "gone" in was else {**was, "gone": before or now.isoformat()}
    first: dict[tuple[str, ...], dict[str, Any]] = {}
    for h in (*had, *feed):
        if (was := seen.get(h.id)) and was["at"] < first.setdefault(news_sort.words(h.title), was)["at"]:
            first[news_sort.words(h.title)] = was
    for h in feed:
        if (was := first[news_sort.words(h.title)])["at"] < seen[h.id]["at"]:
            seen[h.id] = {k: v for k, v in was.items() if k != "gone"}
    return {"loaded": now.isoformat(), "seen": seen}


def _still_seen(record: dict[str, Any]) -> dict[str, Any]:
    """Without the ids that were last in the feed 7 days ago."""
    since = _now() - KEPT
    seen = {key: was for key, was in (record.get("seen") or {}).items() if datetime.fromisoformat(was.get("gone") or record["loaded"]) > since}
    return {**record, "seen": seen}


def _rooms_today(day: str) -> list[dict[str, Any]]:
    """How many messages people wrote today (UTC) in the busiest rooms that everybody may join. Only numbers. Empty unless everyone can see
    Community."""
    if community.visible_to() != "everyone":
        return []
    rooms = [r for r in community.all_rooms() if r["state"] != "closed" and r["last_message_id"]]
    counted = []
    for room in sorted(rooms, key=lambda r: -r["last_message_id"])[:BUSY_ROOMS]:
        query = supabase.table("chat_messages").select("id", count="exact").eq("room_id", room["id"]).gte("created_at", day)
        n = query.is_("hidden_at", "null").not_.is_("user_id", "null").limit(1).execute().count or 0
        if n:
            counted.append({"room": room, "messages": n})
    return sorted(counted, key=lambda c: -c["messages"])[:TILE]


def _room_name(room: dict[str, Any], clubs: dict[int, str]) -> str:
    match = room.get("about") or {}
    if room["kind"] == "match" and match.get("home") and match.get("away"):
        return f"{match['home']['short_name']} vs {match['away']['short_name']}"
    return community.room_name(room, clubs)


class News:
    def __init__(self, svc: FootballService, transport: Any = None) -> None:
        self.svc, self.transport = svc, transport
        self.on = False
        self.known = False  # whether what is saved has been read
        self.hidden: dict[str, str] = {}
        self.items: dict[str, Item] = {}  # in the feed's order, then those that have left it
        self.seen: dict[str, dict[str, Any]] = {}  # `news_seen`,
        self.saved: dict[str, dict[str, Any]] = {}  # and as it was last saved
        self.names = Names()
        self.answers = {source.name: LastAnswer() for source in news_feed.SOURCES}
        self.rooms: tuple[str, list[dict[str, Any]]] = ("", [])  # the day and its numbers
        self.wake = asyncio.Event()
        self._tried = self._counted = self._names_due = float("-inf")
        self._loading = asyncio.Lock()
        self._made = _Answers()

    # -- what is saved -----------------------------------------------------------------------------------------------
    async def read(self) -> None:
        """Once after a start. Until then it is off."""
        if not self.known:
            on, hidden, seen = await run_in_threadpool(lambda: (_read(SWITCH).get("on") is True, _still_hidden(_read(HIDDEN)), _read(SEEN)))
            if not self.known:
                self.on, self.hidden, self.seen, self.saved, self.known = on, hidden, seen, seen, True
                self._changed()

    async def switch(self, admin_id: str, on: bool) -> None:
        """For everyone, at once, and in the moderation log."""
        await self.read()

        def save() -> None:
            if not profiles.is_admin(roles.account(admin_id) or {}):
                raise roles.NotAnAdmin()
            if self.on != on:
                moderation.logged(admin_id, f"news_{'on' if on else 'off'}", {}, lambda: _write(SWITCH, {"on": on}))

        await run_in_threadpool(save)
        self.on = on
        self._changed()
        self.wake.set()

    async def hide(self, admin_id: str, key: str) -> None:
        """Nobody sees this headline any more. Only its id is saved, and the log says only that it was one in the news."""
        await self.read()
        if key not in self.items or key in self.hidden:
            raise NoSuchHeadline()
        hidden = {**_still_hidden(self.hidden), key: _now().isoformat()}

        def save() -> None:
            if not profiles.is_admin(roles.account(admin_id) or {}):
                raise roles.NotAnAdmin()
            moderation.logged(admin_id, "news_hide", {}, lambda: _write(HIDDEN, hidden))

        await run_in_threadpool(save)
        self.hidden = {**self.hidden, **hidden}
        self._changed()

    async def _forget(self) -> None:
        """What is older than 7 days: headlines, the ids of hidden ones, and of those that left the feed."""
        since = _now() - KEPT
        kept = {key: item for key, item in self.items.items() if item.headline.at > since}
        if len(kept) != len(self.items):
            self.items = kept
            self._changed()
        hidden = _still_hidden(self.hidden)
        if len(hidden) != len(self.hidden):
            await run_in_threadpool(_write, HIDDEN, hidden)
            self.hidden = hidden
        async with self._loading:
            self.seen = {name: _still_seen(record) for name, record in self.seen.items()}
            await self._save_seen()

    async def _save_seen(self) -> None:
        """Only if something changed. If it can't be saved, the next look tries again."""
        same = self.seen.keys() == self.saved.keys() and all(record["seen"] == self.saved[name]["seen"] for name, record in self.seen.items())
        if same and all(datetime.fromisoformat(r["loaded"]) - datetime.fromisoformat(self.saved[name]["loaded"]) < SAVE_LOADED for name, r in self.seen.items()):
            return
        seen = self.seen
        try:
            await run_in_threadpool(_write, SEEN, seen)
        except Exception as exc:
            logger.warning("News: the times can't be saved (%s)", type(exc).__name__)
        else:
            self.saved = seen

    # -- loading -----------------------------------------------------------------------------------------------------
    async def _learn_names(self) -> None:
        """The clubs in our team list and the Champions League, and the players in their squads. From the football cache."""
        if time.monotonic() < self._names_due:
            return
        self._names_due = time.monotonic() + NAMES_RETRY
        try:
            clubs = [t for t in await self.svc.onboarding_catalog() if t["league"] != "International"]
        except Exception as exc:
            logger.info("News: the clubs aren't known (%s)", type(exc).__name__)
            return
        complete = bool(clubs)
        try:
            clubs += await self.svc.champions_league_clubs()
        except Exception:
            complete = False
        try:
            players = [p["name"] for p in await self.svc.player_index()]
        except Exception:
            players = []
        if clubs:
            self.names = await run_in_threadpool(Names.of, clubs, players)
        if complete and players:
            self._names_due = time.monotonic() + NAMES_EVERY

    def _sorted(self, headline: Headline, dated: bool, names: Names) -> Item | None:
        """None: it isn't shown."""
        title, summary, url = headline.title, headline.summary, headline.url
        if news_sort.is_betting(title, summary, url):
            return None
        women = news_sort.is_women(title, summary, url)
        clubs = [] if women else names.clubs_in(title)
        named = [] if women else [names.clubs[c] for c in clubs] + sorted(names.players_in(title))
        return Item(headline, news_sort.topic(title, summary), tuple(clubs), tuple(named), dated)

    async def load(self) -> None:
        """Ask every source once. One that fails keeps what it had, up to 7 days old, and the others go on."""
        await self.read()  # without what is saved every headline would look new
        async with self._loading:
            self._tried = time.monotonic()
            await self._learn_names()
            names = self.names
            loaded: dict[str, tuple[Headline, bool]] = {}
            for source in news_feed.SOURCES:
                said = self.answers[source.name]
                try:
                    feed = await news_feed.load(source, said.zone, self.transport)
                except FeedError as exc:
                    said.problem = str(exc)
                    continue
                except Exception as exc:  # its message could have a text of the feed in it
                    logger.warning("News: %s can't be read (%s)", source.name, type(exc).__name__)
                    said.problem = "The answer couldn’t be read."
                    continue
                record = _note(self.seen.get(source.name, {}), feed.headlines, [i.headline for i in self.items.values()], _now())
                self.seen = {**self.seen, source.name: record}
                for h in feed.headlines:
                    was = record["seen"][h.id]
                    loaded[h.id] = replace(h, at=datetime.fromisoformat(was["at"])), "unknown" not in was
                betting = sum(news_sort.is_betting(h.title, h.summary, h.url) for h in feed.headlines)
                self.answers[source.name] = LastAnswer(_now().isoformat(), len(feed.headlines) + feed.left_out, feed.left_out + betting, feed.zone)

            for key, item in self.items.items():
                loaded.setdefault(key, (item.headline, item.dated))

            def sort() -> dict[str, Item]:
                """All of them again, as the clubs and players we know may have changed."""
                since = _now() - KEPT
                items = [item for h, dated in loaded.values() if h.at > since and (item := self._sorted(h, dated, names))]
                once: dict[tuple[str, ...], str] = {}  # a feed can have the same headline with two links: a hidden one stays hidden
                for item in sorted(_in_order(items)[:MOST_KEPT], key=lambda i: i.headline.id not in self.hidden):
                    once.setdefault(news_sort.words(item.headline.title), item.headline.id)
                shown = set(once.values())
                return {item.headline.id: item for item in items if item.headline.id in shown}

            self.items = await run_in_threadpool(sort)
            self._changed()
            await self._save_seen()

    async def load_now(self) -> None:
        """For an admin, also while it is switched off."""
        if self._loading.locked() or time.monotonic() - self._tried < LEAST_BETWEEN:
            raise TooSoon()
        await self.load()

    async def count_rooms(self) -> None:
        self._counted, day = time.monotonic(), _now().date().isoformat()
        try:
            self.rooms = day, await run_in_threadpool(_rooms_today, day)
        except Exception as exc:
            logger.info("News: Community can't be counted (%s)", type(exc).__name__)
            self.rooms = "", []
        self._changed()

    async def look(self) -> None:
        """What the job does every minute."""
        await self.read()
        await self._forget()
        if self.on and time.monotonic() - self._tried >= EVERY:
            await self.load()
        if self.on and time.monotonic() - self._counted >= EVERY:
            await self.count_rooms()

    # -- answers -----------------------------------------------------------------------------------------------------
    def _changed(self) -> None:
        self._made = _Answers(self._made.version + 1)

    def visible(self) -> list[Item]:
        since = _now() - KEPT
        return _in_order(i for key, i in self.items.items() if key not in self.hidden and i.headline.at > since)

    def _answer(self, key: Any, make: Callable[[], dict[str, Any]]) -> Answer:
        made, now = self._made.made, time.monotonic()
        if key in made and now - made[key][0] < ANSWER_AGE:
            made.move_to_end(key)
            return made[key][1]
        body = json.dumps(make(), ensure_ascii=False, separators=(",", ":")).encode()
        answer = Answer(body, gzip.compress(body, 6, mtime=0), f'W/"{hashlib.sha256(body).hexdigest()[:20]}"')
        made[key] = now, answer
        made.move_to_end(key)
        while len(made) > MOST_ANSWERS:
            made.popitem(last=False)
        return answer

    def _club(self, club_id: int | None) -> tuple[int, bool]:
        """The reader's club, or the featured one if they have none or it isn't in our team list. And whether it is theirs."""
        return (club_id, True) if club_id in self.names.clubs else (FEATURED_TEAM_ID, False)

    def _about(self, club: int, yours: bool) -> dict[str, Any] | None:
        name = self.names.clubs.get(club)
        return {"id": club, "name": name, "yours": yours} if name else None

    @staticmethod
    def _tile(item: Item) -> dict[str, Any]:
        """`at` is null if we don't know how old it is."""
        h = item.headline
        return {"title": h.title, "source": h.source, "url": h.url, "at": h.at.isoformat() if item.dated else None}

    def _row(self, item: Item) -> dict[str, Any]:
        return {"id": item.headline.id, **self._tile(item), "topic": item.topic, "clubs": item.clubs}

    def home(self, club_id: int | None) -> Answer:
        """For the homepage: up to 4 headlines per tile. One about the reader's club is only in that tile, unless another would be empty."""
        club, yours = self._club(club_id)

        def make() -> dict[str, Any]:
            items = self.visible()
            own = [i for i in items if club in i.clubs][:TILE]

            def tile(topic: str) -> list[dict[str, Any]]:
                about = [i for i in items if i.topic == topic]
                return [self._tile(i) for i in ([i for i in about if i not in own] or about)[:TILE]]

            day, rooms = self.rooms
            today = rooms if day == _now().date().isoformat() else []
            return {
                "match": tile(MATCH),
                "transfers": tile(TRANSFERS),
                "injuries": tile(INJURIES),
                "club": {**about, "items": [self._tile(i) for i in own]} if (about := self._about(club, yours)) else None,
                "community": [{"room": r["room"]["id"], "name": _room_name(r["room"], self.names.clubs), "messages": r["messages"]} for r in today],
            }

        return self._answer(("home", club, yours), make)

    def page(self, show: str, club_id: int | None, number: int) -> Answer:
        """/news: `show` is one of SHOW. "Trending now" is with the first page."""
        club, yours = self._club(club_id)
        number = min(number, MOST_KEPT // PAGE + 1)

        def make() -> dict[str, Any]:
            items = self.visible()
            if number == 1:
                since = _now() - TRENDING
                names = news_sort.trending((i.headline.title, i.topic, i.names) for i in items if i.dated and i.headline.at > since)
            if show != "all":
                items = [i for i in items if (club in i.clubs if show == "club" else i.topic == SHOW[show])]
            start = (number - 1) * PAGE
            answer = {"items": [self._row(i) for i in items[start : start + PAGE]], "more": len(items) > start + PAGE, "club": self._about(club, yours)}
            return {**answer, "trending": names} if number == 1 else answer

        return self._answer(("page", show, club, yours, number), make)

    def of_club(self, club_id: int, number: int) -> Answer:
        """The tab on a club's page. The first headline has its summary."""
        number = min(number, MOST_KEPT // PAGE + 1)
        club = club_id if club_id in self.names.clubs else None

        def make() -> dict[str, Any]:
            items = [i for i in self.visible() if club in i.clubs]
            start = (number - 1) * PAGE
            rows = [self._row(i) for i in items[start : start + PAGE]]
            if rows and number == 1:
                rows[0]["summary"] = items[0].headline.summary
            return {"items": rows, "more": len(items) > start + PAGE}

        return self._answer(("club", club, number), make)

    def panel(self) -> dict[str, Any]:
        """For /admin."""
        items = self.visible()
        latest = [{**self._row(i), "clubs": [self.names.clubs[c] for c in i.clubs if c in self.names.clubs]} for i in items[:LATEST]]
        return {"on": self.on, "sources": [{"name": name, **vars(said)} for name, said in self.answers.items()], "shown": len(items), "latest": latest}


_news: News | None = None


def enabled() -> bool:
    """Demo mode asks nobody outside."""
    return not demo_mode()


def news(svc: FootballService) -> News:
    """Of the running server: the job, the visitors and the admins share it."""
    global _news
    if _news is None:
        _news = News(svc)
    return _news


def is_on() -> bool:
    """For GET /status: whether visitors see it."""
    return enabled() and _news is not None and _news.on


async def news_loop(svc: FootballService) -> None:
    if not enabled():
        return
    ours = news(svc)
    try:
        await ours.read()  # the menu entry shouldn't wait for the first load
    except Exception as exc:
        logger.warning("News: the switch can't be read (%s)", type(exc).__name__)
    await asyncio.sleep(START_DELAY)
    while True:
        ours.wake.clear()
        try:
            await ours.look()
        except Exception as exc:  # never let the background task die, and no text in the log
            logger.warning("News: a look failed (%s)", type(exc).__name__)
        try:
            await asyncio.wait_for(ours.wake.wait(), LOOK)
        except TimeoutError:
            pass
