"""Hourly clean-up of Community while the server is awake (chat_clean_up in supabase_community.sql): deletes messages after
30 days, and match rooms 24 hours after they end; a reported message there stays until a moderator decides, at most those
30 days. Nobody sees what is too old before that either: what is read leaves it out.
"""

from __future__ import annotations

import asyncio
import logging

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import jobs

logger = logging.getLogger(__name__)

START_DELAY_SECONDS = 60
INTERVAL_SECONDS = 3600


def _number(n: int, thing: str) -> str:
    return f"{n:,} {thing}{'' if n == 1 else 's'}"


def run_once() -> None:
    """Clean up, and record it for /admin. Never raises."""
    try:
        gone = supabase.rpc("chat_clean_up", {}).execute().data
        parts = [_number(gone[key], thing) for key, thing in (("messages", "message"), ("match_rooms", "match room")) if gone[key]]
        state, detail = "ok", f"Deleted {' and '.join(parts)}" if parts else "Nothing to delete"
    except Exception as exc:
        state, detail = "failed", f"Run crashed ({type(exc).__name__})"
        logger.warning("Community clean-up crashed: %r", exc)
    logger.info("Community clean-up: %s", detail)
    jobs.record(jobs.COMMUNITY, state, detail)


async def cleanup_loop() -> None:
    await asyncio.sleep(START_DELAY_SECONDS)
    while True:
        await run_in_threadpool(run_once)
        await asyncio.sleep(INTERVAL_SECONDS)
