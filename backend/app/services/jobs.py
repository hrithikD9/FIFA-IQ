"""Last-run status of the background jobs, for the admin dashboard.

Each job writes {at, state, detail} to notifier_state under "job:<name>" after a
run. States: "ok" (every step succeeded), "degraded" (some steps skipped or
failed, at least one succeeded) and "failed" (nothing succeeded, or the job
crashed). Recording is best-effort: a missing table never stops a job.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from app.database import supabase

logger = logging.getLogger(__name__)

WARMUP, NOTIFIER, LEAGUE, PHOTOS, COMMUNITY = "warmup", "notifier", "league_refresh", "photo_links", "community_cleanup"
INVITES, MATCH_ROOMS, LIVE_WATCHER, WEEKLY_EMAIL = "community_invites", "match_rooms", "live_watcher", "weekly_email"
JOBS = (WARMUP, NOTIFIER, LIVE_WATCHER, LEAGUE, PHOTOS, COMMUNITY, INVITES, MATCH_ROOMS, WEEKLY_EMAIL)
STATES = ("ok", "degraded", "failed")


def steps_state(total: int, problems: int) -> str:
    """OK when nothing went wrong, failed when nothing succeeded, degraded in between."""
    if problems <= 0:
        return "ok"
    return "failed" if problems >= total else "degraded"


def record(job: str, state: str, detail: str, now: datetime | None = None) -> None:
    at = (now or datetime.now(timezone.utc)).isoformat()
    try:
        supabase.table("notifier_state").upsert(
            {"key": f"job:{job}", "value": {"at": at, "state": state, "detail": detail}, "updated_at": at},
            on_conflict="key",
        ).execute()
    except Exception as exc:  # the dashboard is the only reader; never break a job over it
        logger.info("Could not record %s job status (%s)", job, type(exc).__name__)


def latest() -> dict[str, dict[str, Any]]:
    """Job name -> last recorded run. Raises if notifier_state can't be read."""
    keys = [f"job:{j}" for j in JOBS]
    rows = supabase.table("notifier_state").select("key, value").in_("key", keys).execute().data or []
    return {r["key"].removeprefix("job:"): r["value"] for r in rows if isinstance(r.get("value"), dict)}
