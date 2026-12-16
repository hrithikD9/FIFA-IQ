"""Background cache warm-up for the free-tier football API.

A cold Fixtures page on a busy matchday needs ~10 provider calls (matches +
standings for every league playing), which exceeds the free limit of 10/minute.
This job refreshes the commonly-viewed data at a gentle pace (one call every
few seconds) so user requests are served from the cache instead.

Each step goes through FootballService, so entries that are still fresh in the
shared Supabase cache cost no provider call at all (safe with several workers).
"""

from __future__ import annotations

import asyncio
import logging
import os
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Awaitable, Callable

from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.core.memory import release
from app.services import jobs
from app.services.football import FEATURED_TEAM_ID, FootballService
from app.services.highlights import home_highlights
from app.services.providers import ProviderError, ProviderRateLimited

logger = logging.getLogger(__name__)

# Leagues whose standings feed league positions on fixture cards.
WARM_STANDINGS = ["PD", "PL", "BL1", "SA", "FL1"]


def warmup_steps(svc: FootballService, today: date | None = None) -> list[tuple[str, Callable[[], Awaitable[Any]]]]:
    today = today or date.today()
    steps: list[tuple[str, Callable[[], Awaitable[Any]]]] = [
        ("competitions", svc.competitions),
        ("matches today±1", lambda: svc.matches(today - timedelta(days=1), today + timedelta(days=1), None, None)),
        ("featured team", lambda: svc.team(FEATURED_TEAM_ID)),
        ("featured team matches", lambda: svc.team_matches(FEATURED_TEAM_ID, None, 50)),
        # Photos are looked up a few at a time (rate limits); each run fills in more.
        ("featured squad photos", lambda: svc.squad_photos(FEATURED_TEAM_ID)),
    ]
    steps += [(f"standings {code}", lambda code=code: svc.standings(code)) for code in WARM_STANDINGS]
    # Player search and lineup links (competition squads, cached for a day).
    steps.append(("player index", svc.player_index))
    # Last: reuses the standings above; refreshes the public homepage highlights.
    steps.append(("homepage highlights", lambda: home_highlights(svc)))
    return steps


@dataclass
class WarmupResult:
    total: int
    reasons: list[str] = field(default_factory=list)  # one per step that didn't succeed

    @property
    def skipped(self) -> int:
        return len(self.reasons)

    def status(self) -> tuple[str, str]:
        """(state, detail) for the admin dashboard."""
        state = jobs.steps_state(self.total, self.skipped)
        if not self.skipped:
            return state, f"All {self.total} steps succeeded"
        why = ", ".join(sorted(set(self.reasons)))
        return state, f"{self.skipped} of {self.total} steps skipped ({why})"


async def run_warmup_once(svc: FootballService, spacing_seconds: float) -> WarmupResult:
    """Run every warm-up step, pausing between them."""
    steps = warmup_steps(svc)
    result = WarmupResult(total=len(steps))
    for name, step in steps:
        try:
            await step()
        except ProviderRateLimited:
            result.reasons.append("rate limit")
            logger.info("Warm-up step %r skipped: rate limited", name)
        except ProviderError as exc:
            result.reasons.append("provider unavailable")
            logger.info("Warm-up step %r skipped: %s", name, type(exc).__name__)
        except Exception:  # never let the background task die
            result.reasons.append("error")
            logger.exception("Warm-up step %r failed", name)
        await asyncio.sleep(spacing_seconds)
    return result


async def warmup_loop(svc: FootballService) -> None:
    interval = float(os.getenv("FOOTBALL_WARMUP_INTERVAL_SECONDS", "900"))
    spacing = float(os.getenv("FOOTBALL_WARMUP_SPACING_SECONDS", "8"))
    await asyncio.sleep(5)  # let the app finish starting
    while True:
        try:
            result = await run_warmup_once(svc, spacing)
            state, detail = result.status()
        except Exception as exc:  # e.g. the step list itself failed
            logger.warning("Football cache warm-up crashed: %s", exc)
            state, detail = "failed", f"Run crashed ({type(exc).__name__})"
        logger.info("Football cache warm-up finished: %s", detail)
        release()
        await run_in_threadpool(jobs.record, jobs.WARMUP, state, detail)
        await asyncio.sleep(interval)


def warmup_enabled() -> bool:
    """Off in demo mode: the snapshot is all there is."""
    return not demo_mode() and os.getenv("FOOTBALL_WARMUP", "1").lower() not in ("0", "false", "no")
