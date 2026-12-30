"""Sends notifications to people's phones and computers (supabase_push.sql, web_push.py).

The database puts every new line of the bell into a queue if its person has a device. This takes the next ones out as soon as the server has
written something that can put one there (app/core/written.py), and every 30 seconds in case something else has. What is taken out is gone from
there, so nothing is sent twice, also with two servers or after a restart. If the server dies while it sends, those few are lost: that is better
than the same goal twice.

Several are sent at a time, but only a few to each push service. So one that is slow only holds up its own, and one that doesn't answer is left
alone for a minute. All of it runs next to the requests and the other jobs, and waits for nothing but the network.

Without the two keys nothing is sent, and what waits is cleared away once an hour.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
import time
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

import httpx
from starlette.concurrency import run_in_threadpool

from app.core import outbound, written
from app.core.demo import demo_mode
from app.services import community, community_invites, push_devices, web_push
from app.services.football import FootballService

logger = logging.getLogger(__name__)

START_DELAY = 10
EVERY = 3  # seconds between two looks at least
UNTOLD = 30  # and at most: for what another server has written, or somebody in Supabase
MORE = 0.5  # while more is waiting than was taken out
NOT_READY = 600
TALKING_EVERY = 60
CLEAR_EVERY = 3600
AT_ONCE = 8  # requests to one push service
UNDERWAY = 200  # notifications taken out of the queue and not sent yet, at most
TIMEOUT = httpx.Timeout(10)
PATIENCE = 60  # seconds that one waits for its turn at a slow push service
RETRY_AFTER = 2
GONE_AFTER = 10  # Google can say "expired" about a new device that works a few seconds later: it has to say so twice, this far apart
FAILURES, PAUSE = 5, 60  # so many without an answer in a row, and that push service is left alone for so many seconds
FINISH = 12  # seconds to finish what is underway when the server stops
KEPT, KEPT_URGENT = 2 * 3600, 600  # seconds after which it is too late, as in push_claim

TALKING = community_invites.TALKING
NOTICES = ("account", "announcement", community_invites.KIND, community_invites.MATCH_INVITE)  # the app opens them in a box
MATCH = re.compile(r"/results/(\d+)")
OF_A_MATCH = ("match_reminder", "countdown", "goal", "result", "schedule_change")
TITLE, BODY = 120, 240  # characters


# -- what a device gets --------------------------------------------------------------------------------------------
def _short(text: str | None, most: int) -> str:
    text = text or ""
    return text if len(text) <= most else f"{text[:most].rstrip()}…"


def _red_card(row: dict[str, Any]) -> bool:
    return row["kind"] == "goal" and (row["data"] or {}).get("card") == "red"


def tag(row: dict[str, Any]) -> str:
    """A newer notification with the same tag takes the place of the older one: there is one line for each match, and one for each red card."""
    match = MATCH.fullmatch(row["link"] or "") if row["kind"] in OF_A_MATCH and not _red_card(row) else None
    if match:
        return f"match-{match[1]}"
    return f"talking-{row['data']['room_id']}" if row["kind"] == TALKING else f"line-{row['notification_id']}"


def message(row: dict[str, Any]) -> dict[str, Any]:
    """What the service worker shows (frontend/public/push-sw.js), from a row of push_claim."""
    kind, title, body, link, data = row["kind"], row["title"], row["body"], row["link"], row["data"] or {}
    if kind == TALKING:
        title, body, link = f"People are talking in {data['name']}", "Have a look when you like", f"/community/{data['room_id']}"
    elif _red_card(row):  # a kind of its own on the device: an older service worker shows the picture of a goal for every "goal"
        kind, title = "red_card", f"🟥 {title}"
    elif kind == "goal":
        title = f"⚽ {title}"
    elif kind == "countdown":  # "15 minutes to kick-off: Barça vs Real Madrid"
        title, _, teams = title.partition(": ")
        body = " · ".join(filter(None, (teams, body)))
    shown = {
        "id": row["notification_id"], "kind": kind, "title": _short(title, TITLE), "body": _short(body, BODY), "tag": tag(row),
        "link": "/notifications" if kind in NOTICES or not link else link,
        "icon": None if (row["image"] or "").endswith(".svg") else row["image"],  # no system shows those
        "kickoff": data.get("kickoff") if kind == "countdown" else None,
    }  # fmt: skip
    return {key: value for key, value in shown.items() if value is not None}


TEST = {"kind": "test", "title": "Notifications work on this device", "body": "You’ll get them here, even when the site is closed.", "tag": "test", "link": "/notifications"}


def newest(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Of those for one person and match that go out together only the last: it would take the place of the others at once."""
    last = {(row["user_id"], tag(row)): row["id"] for row in sorted(rows, key=lambda row: row["id"])}
    return [row for row in rows if last[row["user_id"], tag(row)] == row["id"]]


# -- sending --------------------------------------------------------------------------------------------------------
class Service:
    """One push service: how many requests may go there at a time, and whether it answers at the moment."""

    def __init__(self, name: str) -> None:
        self.name, self.turn = name, asyncio.Semaphore(AT_ONCE)
        self.failures, self.paused_until = 0, 0.0

    def paused(self) -> bool:
        return time.monotonic() < self.paused_until

    def answered(self, ok: bool) -> None:
        self.failures = 0 if ok else self.failures + 1
        if self.failures >= FAILURES:
            self.failures, self.paused_until = 0, time.monotonic() + PAUSE
            logger.warning("Push: no answer from %s, not trying for %d seconds", self.name, PAUSE)


class Sender:
    def __init__(self, ours: web_push.Keys, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.ours, self._transport, self._client = ours, transport, None
        self.services: dict[str, Service] = {}
        self.underway: set[asyncio.Task[None]] = set()
        self.looking: asyncio.Task[bool] | None = None
        self.woken = asyncio.Event()  # something may be waiting, or there is something to report
        self.good: list[int] = []
        self.gone: list[int] = []
        self.failed = 0
        self.problem: str | None = None

    async def _post(self, request: dict[str, Any]) -> httpx.Response:
        if self._client is None:  # only once something is sent
            limits = httpx.Limits(max_connections=len(web_push.SERVICES) * AT_ONCE, max_keepalive_connections=AT_ONCE, keepalive_expiry=60)
            self._client = httpx.AsyncClient(transport=self._transport, timeout=TIMEOUT, limits=limits, follow_redirects=False, trust_env=False, event_hooks=outbound.async_hooks("push services"))
        return await self._client.post(**request)

    async def _try(self, service: Service, request: dict[str, Any], last: bool) -> tuple[str, str | None, float | None]:
        """How it went, "good", "gone" or "failed", the problem in plain words, and after how many seconds to try once more. That is only when it
        surely wasn't taken: a second try after a timeout could send it twice."""
        whose = f"The push service of {service.name}"
        if service.paused():
            return "failed", f"{whose} doesn’t answer. Trying again in a minute.", None
        again = None if last else RETRY_AFTER
        try:
            answer = await self._post(request)
        except httpx.TimeoutException as exc:
            service.answered(False)
            return "failed", f"{whose} took too long to answer.", again if isinstance(exc, httpx.ConnectTimeout) else None
        except httpx.HTTPError as exc:
            service.answered(False)
            return "failed", f"{whose} couldn’t be reached.", again if isinstance(exc, httpx.ConnectError) else None
        code = answer.status_code
        service.answered(code < 500 and code != 429)
        if code in (200, 201, 202, 204):
            return "good", None, None
        if code in (404, 410):
            return "gone", None, None if last else GONE_AFTER
        if code in (401, 403):
            return "failed", f"{whose} doesn’t accept our keys ({code}). Were they changed? Devices get the new ones when their person opens the site.", None
        refused = f"{whose} refused a notification ({code})."
        if code not in (429, 503):
            return "failed", refused, None
        said = answer.headers.get("Retry-After", "")
        wait = int(said) if said.isdigit() else 0
        if wait > 10:
            return "failed", f"{whose} asks us to send less ({code}).", None
        return "failed", refused, again and max(again, wait)

    async def send(self, device: dict[str, Any], text: dict[str, Any], ttl: int, urgent: bool, topic: str | None = None) -> tuple[str, str | None]:
        """To one device. Never raises. Returns what `_try` does, without the seconds, and `report` saves it."""
        try:
            name = web_push.service(device["endpoint"])
            service = self.services.setdefault(name, Service(name))
            began = time.monotonic()
            for last in (False, True):
                async with service.turn:
                    waited = int(time.monotonic() - began)
                    if waited > PATIENCE or waited >= ttl:
                        result, problem, again = "failed", f"The push service of {name} is slow.", None
                    else:
                        result, problem, again = await self._try(service, web_push.request(self.ours, device, text, ttl - waited, urgent, topic), last)
                if again is None:
                    break
                await asyncio.sleep(again)  # without taking a turn from the others
        except Exception as exc:  # its text could have the address in it
            result, problem = "failed", f"A notification couldn’t be sent ({type(exc).__name__})."
        if result == "good":
            self.good.append(device["id"])
        elif result == "gone":
            self.gone.append(device["id"])
        else:
            self.failed, self.problem = self.failed + 1, problem
            logger.warning("Push: %s", problem)
        self.woken.set()
        return result, problem

    async def _row(self, row: dict[str, Any]) -> None:
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(row["created_at"])).total_seconds()
        ttl = int((KEPT_URGENT if row["urgent"] else KEPT) - age)
        if ttl <= 0:
            return
        text, name = message(row), tag(row)
        await asyncio.gather(*(self.send(d, text, ttl, row["kind"] != TALKING, name) for d in row["devices"]))

    async def look(self) -> bool:
        """Take the next ones out of the queue and start to send them. Returns whether there may be more."""
        # If the server stops now, what the database has already given out still has to be sent: see finish().
        self.looking = asyncio.create_task(self._look())
        return await asyncio.shield(self.looking)

    async def _look(self) -> bool:
        room = UNDERWAY - len(self.underway)
        if room <= 0:
            return True
        rows = await run_in_threadpool(push_devices.rpc, "push_claim", {"most": room})
        for row in newest(rows):
            task = asyncio.create_task(self._row(row))
            self.underway.add(task)
            task.add_done_callback(self.underway.discard)
        return len(rows) == room

    async def report(self) -> None:
        """Save how it went since the last time. What can't be saved is only missing in the numbers of /admin."""
        if not (self.good or self.gone or self.failed):
            return
        good, gone, failed, problem = self.good, self.gone, self.failed, self.problem
        self.good, self.gone, self.failed, self.problem = [], [], 0, None
        try:
            await run_in_threadpool(push_devices.rpc, "push_report", {"good": good, "gone": gone, "failures": failed, "problem": problem})
        except Exception as exc:
            logger.warning("Push: the numbers weren't saved (%s)", type(exc).__name__)
            self.gone += gone  # these must go

    async def finish(self) -> None:
        if self.looking:
            await asyncio.wait([self.looking], timeout=FINISH)
        if self.underway:
            await asyncio.wait(self.underway, timeout=FINISH)
        await self.report()
        for task in self.underway:
            task.cancel()
        if self._client:
            await self._client.aclose()


# -- "People are talking" -------------------------------------------------------------------------------------------
async def tell_talking(svc: FootballService) -> int:
    """Put it into the queue for the people of each busy room; the database knows who gets it. Returns how many."""
    rooms = await run_in_threadpool(push_devices.rpc, "push_busy_rooms", {})
    if not rooms:
        return 0
    names = community_invites._names(await community_invites.club_list(svc))
    told = [await run_in_threadpool(push_devices.rpc, "push_talking", {"room": r["id"], "room_name": community.room_name(r, names)}) for r in rooms]
    return sum(told)


async def _talking_loop(svc: FootballService) -> None:
    while True:
        await asyncio.sleep(TALKING_EVERY)
        try:
            await tell_talking(svc)
        except push_devices.NotReady:
            await asyncio.sleep(NOT_READY)
        except Exception as exc:  # never let the background task die
            logger.warning("Push: couldn't look where people are talking (%s)", type(exc).__name__)


# -- the job ----------------------------------------------------------------------------------------------------------
_sender: Sender | None = None  # of the running server


def sender() -> Sender | None:
    """For a test notification. None without the keys."""
    global _sender
    ours = web_push.keys()
    if _sender is None or _sender.ours is not ours:
        _sender = Sender(ours) if ours else None
    return _sender


async def push_loop(svc: FootballService) -> None:
    if demo_mode():
        return
    await asyncio.sleep(START_DELAY)  # let the app finish starting
    running = sender()
    talking = asyncio.create_task(_talking_loop(svc)) if running else None
    if running:
        loop = asyncio.get_running_loop()
        written.tell = lambda: loop.call_soon_threadsafe(running.woken.set)
    try:
        while True:
            pause = EVERY if running else CLEAR_EVERY
            try:
                if running:
                    running.woken.clear()  # before the look: what is written during it gets the next one
                    pause = MORE if await running.look() else EVERY
                    await running.report()
                else:
                    await run_in_threadpool(push_devices.rpc, "push_claim", {"most": 0})
            except push_devices.NotReady:
                logger.warning("Push: not set up. Run %s in Supabase.", push_devices.SQL_FILE)
                pause = NOT_READY
            except Exception as exc:  # never let the background task die
                logger.warning("Push: couldn't look what waits (%s)", type(exc).__name__)
                pause = max(pause, 10)
            await asyncio.sleep(pause)
            if pause == EVERY:
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(running.woken.wait(), UNTOLD - EVERY)
    finally:
        written.tell = None
        if talking:
            talking.cancel()
        if running:
            await running.finish()
