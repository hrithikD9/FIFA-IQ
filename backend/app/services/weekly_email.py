"""The weekly email about someone's favourite club: Monday 08:00 where they are, only for people who said yes (supabase_weekly_email.sql).

Every few minutes the database is asked who is next. For each of them the email is made first, then claimed in the database, then given to Brevo,
one after the other and slowly. So a claim is only open while Brevo is asked: if the server stops then, that email counts as "unknown" and isn't
sent again, and everybody else gets theirs after the restart. With two servers during a deployment only one gets the claim.

If Brevo refuses, it stops at once and says why in /admin. Those who weren't sent to are still next.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import time
import traceback
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.services import brevo, club_colours, club_pictures, jobs, roles, weekly_choices, weekly_facts, weekly_mail
from app.services.football import FEATURED_TEAM_ID, FootballService
from app.services.weekly_choices import TEST, WEEKLY, NotReady
from app.services.weekly_facts import Facts, NotNow

logger = logging.getLogger(__name__)

START_DELAY = 90
EVERY = 300  # seconds between two looks
NOT_READY = 600
BATCH = 20
PACE = 2  # seconds between two emails
IN_A_ROW = 3  # so many failed or unanswered ones, and it stops
AN_HOUR = 3600
FINISH = 12  # seconds to finish the email that is underway when the server stops
BARCA = {"club_id": FEATURED_TEAM_ID, "league": "La Liga"}
ONE_CLICK = "/api/v1/email/one-click/"


class NothingToSay(Exception):
    """Nothing about this club, so nobody would get an email. Its text is the club."""


def enabled() -> bool:
    """Without the key everything about it stays hidden."""
    return brevo.key() is not None and not demo_mode()


def headers(token: str) -> dict[str, str]:
    """RFC 8058, for the "Unsubscribe" of mail programs. The host says our own address."""
    base = (os.getenv("RENDER_EXTERNAL_URL") or "").rstrip("/")
    if not base.startswith("https://"):
        return {}
    return {"List-Unsubscribe": f"<{base}{ONE_CLICK}{token}>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}


class Mailer:
    def __init__(self, svc: FootballService, post: brevo.Brevo | None = None) -> None:
        self.competitions, self.brevo = weekly_facts.Competitions(svc), post or brevo.Brevo()
        self.underway: asyncio.Task[str] | None = None
        self.bad = 0  # failed or unanswered in a row
        self._pictures: dict[tuple[Any, ...], str] = {}

    # -- one email ------------------------------------------------------------------------------------------------
    async def _picture(self, facts: Facts, monday: str, colours: tuple[str, str]) -> tuple[str, str] | None:
        """The same for everyone who gets this email about this club, and another one than the last time."""
        key = (facts.club_id, facts.kind, monday, facts.won)
        if key not in self._pictures:
            last = await run_in_threadpool(weekly_choices.last_of_club, facts.club_id, facts.kind, monday)
            self._pictures[key] = club_pictures.choose(facts.won, (last or {}).get("picture"))
        name = self._pictures[key]
        link = await club_pictures.link(name, facts.club_id, colours)
        return (name, link) if link else None

    async def _prepare(self, reader: dict[str, Any], now: datetime) -> tuple[Facts, tuple[str, str] | None, tuple[str, str]] | None:
        facts = await weekly_facts.collect(self.competitions, reader, now)
        if facts is None:
            return None
        colours = club_colours.pair(facts.club_id, facts.club_colours)
        return facts, await self._picture(facts, reader["monday"], colours), colours

    async def _send(self, claim: dict[str, Any], mail: weekly_mail.Mail) -> brevo.Answer:
        """Ask Brevo and save the answer. As a task of its own, so that a server that stops can still finish it."""
        answer = await self.brevo.send(claim["address"], mail.subject, mail.html, mail.text, headers(claim["token"]))
        await run_in_threadpool(weekly_choices.report, claim["id"], answer.result)
        return answer

    async def _claim_and_send(self, reader: dict[str, Any], kind: str, prepared: Any, now: datetime) -> tuple[str, brevo.Answer | None]:
        facts, picture, colours = prepared
        place = facts.table.place if facts.table else None
        monday = None if kind == TEST else reader["monday"]
        weekly_mail.make(facts, picture, colours, "x", now)  # if it can't be written, that must happen before the claim
        claim = await run_in_threadpool(weekly_choices.claim, reader["user_id"], monday, kind, facts.club_id, picture[0] if picture else None, place)
        if claim["answer"] != "ok":
            return claim["answer"], None
        self.underway = asyncio.create_task(self._send(claim, weekly_mail.make(facts, picture, colours, claim["token"], now)))
        return "ok", await asyncio.shield(self.underway)

    # -- the job --------------------------------------------------------------------------------------------------
    async def _after(self, answer: brevo.Answer) -> bool:
        """Whether it may go on."""
        if answer.result == "sent":
            self.bad = 0
            return True
        if answer.result == "refused":
            await run_in_threadpool(weekly_choices.stop, answer.problem, answer.wait)
            return False
        self.bad += 1
        if self.bad < IN_A_ROW:
            return True
        self.bad = 0
        await run_in_threadpool(weekly_choices.stop, f"{answer.problem} {IN_A_ROW} times in a row.", AN_HOUR if answer.result == "unknown" else brevo.A_DAY)
        return False

    async def look(self) -> tuple[str, str] | None:
        """Send what is due. (state, detail) for /admin, or None if there was nothing to do."""
        state = await run_in_threadpool(weekly_choices.state)
        if not state["on"]:
            return "off", "Switched off."
        problem = state["problem"]
        if problem and datetime.fromisoformat(problem["until"]) > datetime.now(timezone.utc):
            return "failed", problem["text"]
        sent, quiet, broken, seen, left_out, going = 0, 0, 0, set(), set(), True
        while going:
            due = await run_in_threadpool(weekly_choices.due, BATCH, sorted(left_out))
            due = [reader for reader in due if reader["user_id"] not in seen]
            if not due:
                break
            for reader in due:
                seen.add(reader["user_id"])
                if reader["club_id"] in left_out:
                    continue
                now = datetime.now(timezone.utc)
                try:
                    prepared = await self._prepare(reader, now)
                    if prepared is None:
                        await run_in_threadpool(weekly_choices.nothing_to_say, reader)
                        quiet += 1
                        continue
                    said, answer = await self._claim_and_send(reader, reader["frequency"], prepared, now)
                except NotNow:  # the others go on, and the next look tries this club again
                    left_out.add(reader["club_id"])
                    continue
                except NotReady:
                    raise
                except Exception as exc:  # its text could have an address in it
                    if not broken:  # one line is enough: often the others fail for the same reason
                        where = traceback.extract_tb(exc.__traceback__)[-1]
                        logger.warning("Weekly email: one couldn't be made (%s in %s, line %s)", type(exc).__name__, where.name, where.lineno)
                    broken += 1
                    continue
                if said == "full":
                    going = False
                    break
                if answer is None:
                    continue
                sent += answer.result == "sent"
                going = await self._after(answer)
                if not going:
                    return "failed", answer.problem
                await asyncio.sleep(PACE)
        if not (sent or quiet or broken or left_out):
            return None
        if problem and sent:
            await run_in_threadpool(weekly_choices.go_on)
        detail = f"Sent {sent}, {quiet} had no news"
        if left_out:
            detail += f"; {len(left_out)} club{'' if len(left_out) == 1 else 's'} couldn’t be loaded and will be tried again"
        if broken:
            detail += f"; {broken} couldn’t be made and will be tried again"
        return ("degraded" if left_out or broken else "ok"), detail

    # -- for an admin -------------------------------------------------------------------------------------------------
    async def _for_admin(self, admin: dict[str, Any], zone: str, now: datetime) -> tuple[dict[str, Any], Any]:
        account = await run_in_threadpool(roles.account, admin["id"]) or {}
        club = ((account.get("user_metadata") or {}).get("favorites") or {}).get("club") or {}
        own = {"club_id": club["id"], "league": club.get("league")} if isinstance(club.get("id"), int) else BARCA
        try:
            today = now.astimezone(ZoneInfo(zone)).date()
        except Exception:
            zone, today = "UTC", now.date()
        reader = {"user_id": admin["id"], "frequency": WEEKLY, "time_zone": zone, "monday": (today - timedelta(days=today.weekday())).isoformat(), **own}
        self.competitions.hurry = True
        try:
            prepared = await self._prepare(reader, now)
        finally:
            self.competitions.hurry = False
        if prepared is None:
            raise NothingToSay(club.get("name") or "Barça")
        return reader, prepared

    async def test(self, admin: dict[str, Any], zone: str) -> tuple[str, str | None]:
        """To the admin's own address, also while it is switched off. What became of it ("sent", "failed", "unknown", "refused", "wait", "full" or
        "gone"), and the problem. If it arrives, a stop is over. Raises NotNow and NothingToSay."""
        now = datetime.now(timezone.utc)
        reader, prepared = await self._for_admin(admin, zone, now)
        said, answer = await self._claim_and_send(reader, TEST, prepared, now)
        if answer is None:
            return said, None
        if answer.result == "sent":
            self.bad = 0
            await run_in_threadpool(weekly_choices.go_on)
        elif answer.result == "refused":
            await run_in_threadpool(weekly_choices.stop, answer.problem, answer.wait)
        return answer.result, answer.problem

    async def preview(self, admin: dict[str, Any], zone: str) -> weekly_mail.Mail:
        """The same email, with links that belong to nobody."""
        now = datetime.now(timezone.utc)
        _, (facts, picture, colours) = await self._for_admin(admin, zone, now)
        return weekly_mail.make(facts, picture, colours, None, now)

    async def finish(self) -> None:
        if self.underway and not self.underway.done():
            await asyncio.wait([self.underway], timeout=FINISH)
        await self.brevo.close()


_mailer: Mailer | None = None


def mailer(svc: FootballService) -> Mailer:
    """Of the running server: the job and the admins share it."""
    global _mailer
    if _mailer is None:
        _mailer = Mailer(svc)
    return _mailer


def _last_run() -> tuple[str, str] | None:
    """What /admin shows now, so that a restart alone changes nothing there."""
    run = jobs.latest().get(jobs.WEEKLY_EMAIL)
    return (run["state"], run["detail"]) if run else None


async def weekly_email_loop(svc: FootballService) -> None:
    if not enabled():
        return
    ours, told, told_at = mailer(svc), None, float("-inf")
    await asyncio.sleep(START_DELAY)  # after a deployment the server before has stopped by then
    with contextlib.suppress(Exception):
        told = await run_in_threadpool(_last_run)
    try:
        while True:
            pause = EVERY
            try:
                run = await ours.look()
                if run is None and (told is None or told[0] == "off"):
                    run = ("ok", "Nobody’s turn yet.")
            except NotReady:
                logger.info("Weekly email: not set up. Run %s in Supabase.", weekly_choices.SQL_FILE)
                run, pause = None, NOT_READY
            except Exception as exc:  # never let the background task die
                logger.warning("Weekly email: the run crashed (%s)", type(exc).__name__)
                run = ("failed", f"Run crashed ({type(exc).__name__})")
            if run and (run != told or (run[0] == "failed" and time.monotonic() - told_at >= AN_HOUR)):  # not every few minutes the same
                told, told_at = run, time.monotonic()
                await run_in_threadpool(jobs.record, jobs.WEEKLY_EMAIL, *run)
            await asyncio.sleep(pause)
    finally:
        with contextlib.suppress(Exception):
            await ours.finish()
