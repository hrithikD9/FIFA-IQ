"""The pictures of the weekly email: drawn once in a club's colours, saved in a public bucket (supabase_weekly_email.sql) and used again."""

from __future__ import annotations

import asyncio
import logging
import os
import sys
from pathlib import Path
from typing import Any

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services import club_art

logger = logging.getLogger(__name__)

BUCKET = "email-art"
VERSION = "v1"  # another one when the drawings change
AFTER_A_WIN, OTHERWISE = ("goal", "fans"), ("shot", "shirt")
BACKEND = Path(__file__).resolve().parents[2]
TIMEOUT = 90
YEAR = "31536000"

_saved: set[str] | None = None  # the files in the bucket, once they were listed
_drawing = asyncio.Lock()  # one at a time


def choose(won: bool, last: str | None) -> str:
    """Not the one this club had last."""
    pictures = AFTER_A_WIN if won else OTHERWISE
    return pictures[1] if pictures[0] == last else pictures[0]


def _bucket() -> Any:
    return supabase.storage.from_(BUCKET)


async def draw(picture: str, primary: str, secondary: str, striped: bool) -> bytes:
    """As PNG, 1040 x 520. The process gets none of our keys."""
    command = (sys.executable, "-m", "app.services.draw_picture", picture, primary, secondary, "striped" if striped else "plain")
    env = {name: os.environ[name] for name in ("PATH", "LD_LIBRARY_PATH") if name in os.environ}
    process = await asyncio.create_subprocess_exec(*command, cwd=BACKEND, env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    try:
        png, _ = await asyncio.wait_for(process.communicate(), TIMEOUT)
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    if process.returncode or not png.startswith(b"\x89PNG"):
        raise RuntimeError(f"drawing ended with {process.returncode}")
    return png


async def link(picture: str, club_id: int, colours: tuple[str, str]) -> str | None:
    """The public link of a picture, drawn and saved if it isn't there yet. None if that fails: the email goes without."""
    global _saved
    striped = club_id in club_art.STRIPED
    name = f"{VERSION}-{picture}-{colours[0][1:]}-{colours[1][1:]}{'-striped' if striped else ''}.png"
    try:
        async with _drawing:
            if _saved is None:
                _saved = {f["name"] for f in await run_in_threadpool(lambda: _bucket().list("", {"limit": 1000}))}
            if name not in _saved:
                png = await draw(picture, *colours, striped)
                options = {"content-type": "image/png", "cache-control": YEAR, "upsert": "true"}
                await run_in_threadpool(lambda: _bucket().upload(name, png, options))
                _saved.add(name)
        return _bucket().get_public_url(name).rstrip("?")
    except Exception as exc:
        logger.warning("Weekly email: no picture %s (%s: %s)", name, type(exc).__name__, exc)
        return None
