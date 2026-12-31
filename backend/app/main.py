import asyncio
import contextlib
import logging
import os
import sys
from contextlib import asynccontextmanager
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.core.memory import memory_log_loop, memory_mb
from app.core.outbound import outbound_log_loop
from app.routers import admin, ask, comments, community, community_matches, community_moderation, fans, follows, football, history, home, league, legends, news, news_admin, notifications, predictions, profile, teams, weekly_email, weekly_email_admin
from app.services import legends as legends_service
from app.services.club_wiki import close_wiki
from app.services.community_cleanup import cleanup_loop
from app.services.community_invites import invites_loop
from app.services.community_live import sender_loop
from app.services.community_matches import matches_loop
from app.services.football import FootballService, close_football_service, get_football_service
from app.services.live_watcher import live_watcher_loop, watcher_enabled
from app.services.news import is_on as news_is_on
from app.services.news import news_loop
from app.services.notifier import notifier_enabled, notifier_loop
from app.services.photos import photo_links_enabled, photo_links_loop
from app.services.predictor import get_predictor
from app.services.providers import close_wikipedia_http
from app.services.push_sender import push_loop
from app.services.warmup import warmup_enabled, warmup_loop
from app.services.weekly_email import weekly_email_loop

load_dotenv()

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)


def _get_cors_origins(env: dict[str, str] | os._Environ[str] = os.environ) -> list[str]:
    """Build the allowed-origins list from the ALLOWED_ORIGINS env var.

    Accepts a comma-separated string (e.g. "https://fifa-iq.vercel.app,http://localhost:5173").
    CORS_ORIGINS, the older name, is still read when ALLOWED_ORIGINS is unset. With neither
    set, the local development origins are allowed so the backend works out of the box.
    """
    raw = env.get("ALLOWED_ORIGINS") or env.get("CORS_ORIGINS") or "http://localhost:5173,http://localhost:3000"
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["http://localhost:5173"]


def worker_count(argv: list[str], env: dict[str, str] | os._Environ[str]) -> int:
    """Workers asked for by `--workers N` / `-w N` (uvicorn, gunicorn) or WEB_CONCURRENCY."""
    for i, arg in enumerate(argv):
        value = None
        if arg.startswith("--workers="):
            value = arg.split("=", 1)[1]
        elif arg in ("--workers", "-w") and i + 1 < len(argv):
            value = argv[i + 1]
        if value is not None and value.isdigit():
            return int(value)
    concurrency = env.get("WEB_CONCURRENCY", "")
    return int(concurrency) if concurrency.isdigit() else 1


MODEL_LOAD_DELAY = 5.0  # seconds: first the server opens its port and answers /health


async def _load_model() -> None:
    """The prediction model takes seconds to load: before the first visitor needs it, and in a thread, so that the server still answers."""
    await asyncio.sleep(MODEL_LOAD_DELAY)
    try:
        logger.info("Prediction model: %s", (await run_in_threadpool(get_predictor)).info.version)
    except Exception:  # the pages that need it try again
        logger.exception("The prediction model can't be loaded")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("FIFA-IQ API ready: %d routes (see /docs)", len(app.routes))
    if worker_count(sys.argv, os.environ) > 1:
        logger.warning(
            "Run the backend with a single worker: background jobs and rate limits are per process, "
            "so more workers repeat the jobs and exceed the free-tier limits."
        )

    tasks = [asyncio.create_task(_load_model()), asyncio.create_task(memory_log_loop()), asyncio.create_task(sender_loop()), asyncio.create_task(cleanup_loop())]
    tasks.append(asyncio.create_task(outbound_log_loop()))
    tasks.append(asyncio.create_task(invites_loop(get_football_service())))
    tasks.append(asyncio.create_task(matches_loop(get_football_service())))
    tasks.append(asyncio.create_task(push_loop(get_football_service())))
    tasks.append(asyncio.create_task(weekly_email_loop(get_football_service())))
    tasks.append(asyncio.create_task(news_loop(get_football_service())))
    if warmup_enabled():
        tasks.append(asyncio.create_task(warmup_loop(get_football_service())))
    if notifier_enabled():
        tasks.append(asyncio.create_task(notifier_loop(get_football_service())))
    if watcher_enabled():
        tasks.append(asyncio.create_task(live_watcher_loop(get_football_service())))
    if photo_links_enabled():
        tasks.append(asyncio.create_task(photo_links_loop()))
    yield
    for task in tasks:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
    await close_football_service()
    await close_wiki()
    await close_wikipedia_http()


app = FastAPI(title="FIFA-IQ API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_cors_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(teams.router, prefix="/api/v1/teams", tags=["Teams"])
app.include_router(predictions.router, prefix="/api/v1/predictions", tags=["Predictions"])
app.include_router(admin.router, prefix="/api/v1/admin", tags=["Admin"])
app.include_router(football.router, prefix="/api/v1/football", tags=["Football Data"])
app.include_router(history.router, prefix="/api/v1/history", tags=["History"])
app.include_router(home.router, prefix="/api/v1/home", tags=["Home"])
app.include_router(follows.router, prefix="/api/v1/follows", tags=["Follows"])
app.include_router(notifications.router, prefix="/api/v1/notifications", tags=["Notifications"])
app.include_router(league.router, prefix="/api/v1/league", tags=["League"])
app.include_router(profile.router, prefix="/api/v1/profile", tags=["Profile"])
app.include_router(ask.router, prefix="/api/v1/ask", tags=["Ask the match"])
app.include_router(legends.router, prefix="/api/v1/legends", tags=["Legends"])
app.include_router(comments.router, prefix="/api/v1/comments", tags=["Match comments"])
app.include_router(fans.router, prefix="/api/v1/fans", tags=["Fan cards"])
app.include_router(community.router, prefix="/api/v1/community", tags=["Community"])
app.include_router(community_moderation.router, prefix="/api/v1/admin/community", tags=["Admin"])
app.include_router(community_matches.router, prefix="/api/v1/admin/community", tags=["Admin"])
app.include_router(weekly_email.router, prefix="/api/v1/email", tags=["Weekly email"])
app.include_router(weekly_email_admin.router, prefix="/api/v1/admin/weekly-email", tags=["Admin"])
app.include_router(news.router, prefix="/api/v1/news", tags=["News"])
app.include_router(news_admin.router, prefix="/api/v1/admin/news", tags=["Admin"])


@app.api_route("/health", methods=["GET", "HEAD"], tags=["Status"])
def health() -> dict[str, str]:
    """Liveness check for the host (Render) and uptime monitors: answers at once, without
    calling the database or any external API."""
    return {"status": "ok"}


@app.get("/health/memory", tags=["Status"])
def health_memory(
    _: dict[str, Any] = Depends(admin.verify_admin_user), svc: FootballService = Depends(get_football_service)
) -> dict[str, Any]:
    """Admin only: resident memory of this process in MB (Render restarts it at 512 MB)
    and the API payloads held in memory (count, and MB as JSON; the legends cache included)."""
    caches = (svc.cache, legends_service.cache)
    return {
        **memory_mb(),
        "cache_entries": sum(c.memory_entries() for c in caches),
        "cache_mb": round(sum(c.memory_bytes() for c in caches) / 2**20, 1),
    }


@app.get("/", tags=["Legacy (deprecated)"], deprecated=True)
def root() -> dict[str, str]:
    """Health check endpoint for the FIFA-IQ backend."""
    return {"status": "ok", "message": "FIFA-IQ backend is running"}


@app.get("/api/v1/status", tags=["Status"])
def app_status() -> dict[str, bool]:
    """Public: whether the app is serving the frozen demo snapshot (DEMO_MODE=1), and whether News is switched on."""
    return {"demo": demo_mode(), "news": news_is_on()}
