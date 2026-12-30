from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, cast
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, status
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator
from starlette.concurrency import run_in_threadpool

from app.core.security import forget_user, get_current_user
from app.database import supabase
from app.services import account_list, account_notices, announcements, comments, community, community_invites, hidden_profiles, jobs, league, live_events, match_alerts, moderation, mutes, profiles, push_devices, roles, web_push, weekly_email
from app.services.admin_stats import build_overview, user_row
from app.services.football import get_football_service
from app.services.live_watcher import watcher_enabled
from app.services.notifier import _name as team_name
from app.services.notifier import notifier_enabled
from app.services.paging import all_rows
from app.services.photos import photo_links_enabled
from app.services.providers import ApiFootballProvider, ProviderError
from app.services.warmup import warmup_enabled

router = APIRouter()
logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Admin authorization
# ---------------------------------------------------------------------------
def verify_admin_user(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Enforce admin access using server-controlled Supabase app metadata."""
    if not profiles.is_admin(current_user):
        logger.warning(f"Admin access denied for user_id: {current_user.get('id')}")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required.",
        )

    return current_user


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------
class ProviderUsage(BaseModel):
    provider: str
    requests_24h: int
    errors_24h: int
    rate_limited_24h: int
    avg_latency_ms: int | None
    last_request_at: str | None
    last_error: str | None


class ApiUsage(BaseModel):
    window_hours: int
    providers: list[ProviderUsage]
    recent_errors: list[dict[str, Any]]


@router.get("/api-usage", response_model=ApiUsage, status_code=status.HTTP_200_OK)
def get_api_usage(admin: dict[str, Any] = Depends(verify_admin_user)) -> ApiUsage:
    """External football API health for the last 24 hours (admin only)."""
    since = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    try:
        # Per-provider counts are aggregated in the database (supabase_admin_stats.sql).
        usage = supabase.rpc("admin_api_usage", {"since": since}).execute()
        errors_resp = (
            supabase.table("api_request_logs")
            .select("provider, endpoint, status_code, ok, latency_ms, error, created_at")
            .gte("created_at", since)
            .eq("ok", False)
            .order("created_at", desc=True)
            .limit(20)
            .execute()
        )
    except Exception as exc:
        logger.error(f"Admin Router Error (api usage): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="API usage log is unavailable. Run backend/supabase_football_api.sql and backend/supabase_admin_stats.sql in Supabase.",
        ) from exc

    providers = [
        ProviderUsage(
            provider=row["provider"],
            requests_24h=row["requests"],
            errors_24h=row["errors"],
            rate_limited_24h=row["rate_limited"],
            avg_latency_ms=row["avg_latency_ms"],
            last_request_at=row["last_request_at"],
            last_error=row["last_error_at"],
        )
        for row in cast(list[dict[str, Any]], usage.data or [])
    ]
    recent_errors = cast(list[dict[str, Any]], errors_resp.data or [])
    return ApiUsage(window_hours=24, providers=providers, recent_errors=recent_errors)


# ---------------------------------------------------------------------------
# Dashboard: overview + users
# ---------------------------------------------------------------------------
_USERS_PAGE_SIZE = 200
_STATS_UNAVAILABLE = "Admin stats are unavailable. Run backend/supabase_admin_stats.sql in Supabase."


def _model_to_dict(obj: Any) -> dict[str, Any]:
    return obj.model_dump() if hasattr(obj, "model_dump") else dict(obj)


def _list_all_users() -> list[dict[str, Any]]:
    """All Supabase Auth users (service-role admin API), paging until exhausted."""
    users: list[dict[str, Any]] = []
    page = 1
    while True:
        batch = supabase.auth.admin.list_users(page=page, per_page=_USERS_PAGE_SIZE)
        users.extend(_model_to_dict(u) for u in batch)
        if len(batch) < _USERS_PAGE_SIZE:
            return users
        page += 1


def _recent_predictions() -> list[dict[str, Any]]:
    resp = (
        supabase.table("predictions")
        .select("id, user_id, match_id, win_prob_home, win_prob_away, draw_prob, created_at")
        .order("created_at", desc=True)
        .limit(10)
        .execute()
    )
    return cast(list[dict[str, Any]], resp.data or [])


def _enrich_predictions(rows: list[dict[str, Any]], users_by_id: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Attach team names and the predicting user's email/name to prediction rows."""
    match_ids = sorted({r["match_id"] for r in rows if r.get("match_id") is not None})
    matches = (
        cast(list[dict[str, Any]], supabase.table("matches").select("id, home_team_id, away_team_id").in_("id", match_ids).execute().data or [])
        if match_ids
        else []
    )
    matches_by_id = {m["id"]: m for m in matches}
    team_ids = sorted({t for m in matches for t in (m.get("home_team_id"), m.get("away_team_id")) if t is not None})
    teams = (
        cast(list[dict[str, Any]], supabase.table("teams").select("id, name").in_("id", team_ids).execute().data or [])
        if team_ids
        else []
    )
    team_names = {t["id"]: t["name"] for t in teams}

    enriched = []
    for r in rows:
        match = matches_by_id.get(r.get("match_id")) or {}
        user = users_by_id.get(r.get("user_id")) or {}
        enriched.append(
            {
                **r,
                "home_team": team_names.get(match.get("home_team_id")),
                "away_team": team_names.get(match.get("away_team_id")),
                "user_email": user.get("email"),
                "user_name": user.get("full_name"),
            }
        )
    return enriched


@router.get("/overview", status_code=status.HTTP_200_OK)
def get_admin_overview(admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """User and prediction KPIs, a 14-day prediction trend and the latest predictions."""
    try:
        raw_users = account_list.everyone(_list_all_users)
        rows_by_id = {u.get("id"): user_row(u, 0) for u in raw_users}
        overview = build_overview(raw_users, datetime.now(timezone.utc))
        overview["predictions"] = supabase.rpc("admin_prediction_summary", {"trend_days": 14}).execute().data
        overview["recent_predictions"] = _enrich_predictions(_recent_predictions(), rows_by_id)
        return overview
    except Exception as exc:
        logger.error(f"Admin Router Error (overview): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_STATS_UNAVAILABLE,
        ) from exc


@router.get("/users", status_code=status.HTTP_200_OK)
def list_users(admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Registered users with role, sign-in activity and prediction counts, newest first."""
    try:
        raw_users = account_list.everyone(_list_all_users)
        counts = cast(dict[str, int], supabase.rpc("admin_prediction_counts_by_user").execute().data or {})
        users = [user_row(u, counts.get(u.get("id"), 0)) for u in raw_users]
        users.sort(key=lambda u: u["created_at"] or "", reverse=True)
        return {"users": users, "total": len(users)}
    except Exception as exc:
        logger.error(f"Admin Router Error (users): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_STATS_UNAVAILABLE,
        ) from exc


@router.post("/league/refresh", status_code=status.HTTP_200_OK)
async def refresh_league(admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, int]:
    """Run the notifier's prediction-league step now: rebuild club Elo and record the
    model's picks for the coming week. On a cold cache this takes a few minutes."""
    try:
        return await league.refresh_and_record(get_football_service(), datetime.now(timezone.utc))
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc


# ---------------------------------------------------------------------------
# Dashboard: background jobs + Fan vs AI League
# ---------------------------------------------------------------------------
_JOB_LABELS = {jobs.WARMUP: "Cache warm-up", jobs.NOTIFIER: "Notifier", jobs.LEAGUE: "League refresh", jobs.PHOTOS: "Photo links",
               jobs.COMMUNITY: "Community clean-up", jobs.INVITES: "Community invitations", jobs.MATCH_ROOMS: "Match rooms",
               jobs.LIVE_WATCHER: "Live watcher", jobs.WEEKLY_EMAIL: "Weekly email"}  # fmt: skip


@router.get("/jobs", status_code=status.HTTP_200_OK)
def get_jobs(admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Last run of each background job: ok, degraded, failed, off, or never (not run yet). `live_alerts`: whether alerts for goals, red cards
    and countdowns are on for everyone. `live_events`: API-Football's requests of today, its last answer, and the red cards."""
    try:
        runs, live_alerts, live_events_now = jobs.latest(), match_alerts.is_on(), live_events.numbers()
    except Exception as exc:
        logger.error(f"Admin Router Error (jobs): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Job status is unavailable. Run backend/supabase_notifications.sql in Supabase.",
        ) from exc

    # The league refresh runs inside the notifier, or on demand (POST /admin/league/refresh, script).
    enabled = {jobs.WARMUP: warmup_enabled(), jobs.NOTIFIER: notifier_enabled(), jobs.LEAGUE: notifier_enabled(),
               jobs.PHOTOS: photo_links_enabled(), jobs.COMMUNITY: True, jobs.INVITES: True, jobs.MATCH_ROOMS: True,
               jobs.LIVE_WATCHER: watcher_enabled(), jobs.WEEKLY_EMAIL: weekly_email.enabled()}  # fmt: skip
    out = []
    for name in jobs.JOBS:
        if name == jobs.WEEKLY_EMAIL and not enabled[name]:
            continue  # without its key nothing of it is shown
        run = runs.get(name) or {}
        if name == jobs.LIVE_WATCHER and enabled[name] and not live_alerts:
            run = {"state": "off", "detail": "Alerts for goals, red cards and countdowns are switched off for everyone.", "at": run.get("at")}
        state = run.get("state") if run.get("state") in (*jobs.STATES, "off") else "never"
        if not enabled[name] and (name != jobs.LEAGUE or not run):
            state = "off"
        out.append({"name": name, "label": _JOB_LABELS[name], "enabled": enabled[name], "state": state,
                    "at": run.get("at"), "detail": run.get("detail")})  # fmt: skip
    ready = ApiFootballProvider().configured
    return {"jobs": out, "live_alerts": live_alerts, "live_events": {"ready": ready, **live_events_now}}


class LiveAlertsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    on: StrictBool


@router.put("/live-alerts", status_code=status.HTTP_200_OK)
def set_live_alerts(request: LiveAlertsIn, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, bool]:
    """Alerts for goals, red cards and countdowns on or off for everyone. Off: within a minute the live watcher stops, so there are no goal cards either; the
    notifier still sends kick-offs and results. What happens while they are off isn't sent later. It is in the moderation log."""
    try:
        match_alerts.switch(admin["id"], request.on)
    except roles.NotAnAdmin as exc:
        forget_user(admin["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except Exception as exc:
        logger.error(f"Admin Router Error (live alerts): {exc}", exc_info=True)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="The alerts couldn't be changed right now. Please try again.") from exc
    return {"on": request.on}


def _push_unavailable(exc: Exception) -> HTTPException:
    logger.error("Admin Router Error (push): %s", type(exc).__name__)
    detail = f"Run {push_devices.SQL_FILE} in Supabase." if isinstance(exc, push_devices.NotReady) else "Phone notifications are unavailable right now. Please try again."
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail)


@router.get("/push", status_code=status.HTTP_200_OK)
def get_push(admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Notifications on phones and computers: `ready` (the keys are there), `settings` with the two switches and the numbers of "People are talking",
    their `limits`, how many `people` and `devices` have them on, `sent` and `failed` in the last 24 hours, and the last `problem` with its time."""
    try:
        limits = {name: {"least": least, "most": most} for name, (_, least, most) in push_devices.LIMITS.items()}
        return {"ready": web_push.keys() is not None, "settings": push_devices.settings(), "limits": limits, **push_devices.numbers()}
    except Exception as exc:
        raise _push_unavailable(exc) from exc


class PushIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    on: StrictBool | None = None
    ask: StrictBool | None = Field(None, description="Whether the page asks people to turn notifications on.")
    people: StrictInt | None = Field(None, description="So many different people have written in a room")
    minutes: StrictInt | None = Field(None, description="within so many minutes.")
    per_day: StrictInt | None = Field(None, description="At most so many in 24 hours for each person, all rooms together,")
    gap: StrictInt | None = Field(None, description="and at least so many minutes between two.")

    @model_validator(mode="after")
    def within_limits(self) -> PushIn:
        for name, (_, least, most) in push_devices.LIMITS.items():
            value = getattr(self, name)
            if value is not None and not least <= value <= most:
                raise ValueError(f"{name} must be from {least} to {most}")
        return self


@router.put("/push", status_code=status.HTTP_200_OK)
def set_push(request: PushIn, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Change some of the settings; returns all. Off: nothing goes to devices any more, also not what waits, and it isn't sent later. The bell and
    the pop-ups on the page stay. It is in the moderation log."""
    try:
        return push_devices.change(admin["id"], request.model_dump(exclude_none=True))
    except roles.NotAnAdmin as exc:
        forget_user(admin["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except Exception as exc:
        raise _push_unavailable(exc) from exc


def _per_pick(points: int, graded: int) -> float | None:
    return round(points / graded, 2) if graded else None


@router.get("/league", status_code=status.HTTP_200_OK)
def get_league_stats(admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Fan vs AI League this season: players, picks this round, fans vs the model in points per graded pick."""
    now = datetime.now(timezone.utc)
    season, rnd = league.season_start(now), league.round_start(now)
    try:
        params = {"season_start": season.isoformat(), "round_start": rnd.isoformat()}
        rows = all_rows(lambda: supabase.rpc("league_leaderboard", params).order("user_id"))
        week = (
            supabase.table("league_picks").select("id", count="exact")
            .gte("kickoff", rnd.isoformat()).lt("kickoff", (rnd + timedelta(days=7)).isoformat())
            .limit(1).execute()
        )  # fmt: skip
    except Exception as exc:
        logger.error(f"Admin Router Error (league): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="League stats are unavailable. Run backend/supabase_league.sql in Supabase.",
        ) from exc

    fans = [r for r in rows if not r.get("is_model")]
    model = next((r for r in rows if r.get("is_model")), {})
    fan_points, fan_graded = sum(int(r["points"]) for r in fans), sum(int(r["graded"]) for r in fans)
    return {
        "season_start": season.date().isoformat(),
        "round_start": rnd.date().isoformat(),
        "players": len(fans),
        "picks_this_round": week.count or 0,
        "fans": {"points": fan_points, "graded": fan_graded, "per_pick": _per_pick(fan_points, fan_graded)},
        "model": {
            "points": int(model.get("points") or 0),
            "graded": int(model.get("graded") or 0),
            "per_pick": _per_pick(int(model.get("points") or 0), int(model.get("graded") or 0)),
        },
    }


# ---------------------------------------------------------------------------
# Match comments: moderation
# ---------------------------------------------------------------------------
def verify_moderator(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Only people who may handle comments and reports: see profiles.can_moderate."""
    if not profiles.can_moderate(current_user):
        logger.warning(f"Moderation access denied for user_id: {current_user.get('id')}")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Moderator privileges required.")
    return current_user


def _comments_unavailable(exc: Exception) -> HTTPException:
    logger.error(f"Admin Router Error (comments): {exc}", exc_info=True)
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Comments are unavailable. Run backend/supabase_match_comments.sql, backend/supabase_comment_moderation.sql "
        "and backend/supabase_moderation_log.sql in Supabase.",
    )


def _not_your_own() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN, detail="You can't moderate your own comments. Another moderator or an admin decides."
    )


@router.get("/comments/reported", status_code=status.HTTP_200_OK)
async def get_reported_comments(moderator: dict[str, Any] = Depends(verify_moderator)) -> dict[str, Any]:
    """Up to 100 reported comments: hidden ones first, then the latest reported. `match` has the
    two team names, or is null when football data can't give them. A reply has a `parent_id`. Moderators
    who aren't admins don't get their own comments. `author_mute` is the `id` and `muted_until` of the author's
    mute, or null. `author_public_id` and `author_hidden` are for hiding their profile."""
    try:
        rows = await run_in_threadpool(comments.reported, moderator)
    except Exception as exc:
        raise _comments_unavailable(exc) from exc
    svc = get_football_service()

    async def teams(match_id: int) -> dict[str, Any] | None:
        try:
            match = await svc.match(match_id)
        except ProviderError:
            return None
        home, away = (team_name(match.get(side)) for side in ("home_team", "away_team"))
        return {"home": home, "away": away} if home and away else None

    match_ids = list({r["external_match_id"] for r in rows})
    names = dict(zip(match_ids, await asyncio.gather(*map(teams, match_ids))))
    return {"comments": [{**r, "match": names[r["external_match_id"]]} for r in rows]}


@router.delete("/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_comment(
    after: BackgroundTasks, comment_id: int = Path(..., ge=1), moderator: dict[str, Any] = Depends(verify_moderator)
) -> None:
    """Remove anyone's comment, with its replies, likes and reports. Its author gets a notice."""
    try:
        removed = comments.remove(comment_id, moderator)
    except comments.OwnComment as exc:
        raise _not_your_own() from exc
    except Exception as exc:
        raise _comments_unavailable(exc) from exc
    if not removed:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That comment is no longer there.")
    if removed["user_id"] != moderator["id"]:
        after.add_task(account_notices.removed, get_football_service(), removed)
    logger.info("Moderator %s removed comment %s", moderator.get("id"), comment_id)


@router.delete("/comments/{comment_id}/reports", status_code=status.HTTP_204_NO_CONTENT)
def clear_comment_reports(comment_id: int = Path(..., ge=1), moderator: dict[str, Any] = Depends(verify_moderator)) -> None:
    """Keep a reported comment: clears its reports, which also shows it again if it was hidden. It can be reported again."""
    try:
        comments.clear_reports(comment_id, moderator)
    except comments.OwnComment as exc:
        raise _not_your_own() from exc
    except Exception as exc:
        raise _comments_unavailable(exc) from exc


class MuteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hours: Literal[1, 24, 168] = Field(..., description="1 hour, 24 hours or 7 days.")


@router.put("/comments/{comment_id}/mute", status_code=status.HTTP_200_OK)
def mute_author(
    request: MuteIn, after: BackgroundTasks, comment_id: int = Path(..., ge=1), moderator: dict[str, Any] = Depends(verify_moderator)
) -> dict[str, Any]:
    """Stop the comment's author from posting and editing comments for a while, from now. It replaces any mute they
    have. Refused (409) for yourself, admins and moderators. The author gets a notice. Returns the mute's `id` and `muted_until`."""
    try:
        done = mutes.mute(moderator, comment_id, request.hours)
    except mutes.MuteError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except comments.NoSuchComment as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That comment is no longer there.") from exc
    except Exception as exc:
        raise _comments_unavailable(exc) from exc
    if done["before"]:
        after.add_task(account_notices.mute_changed, done["comment"]["user_id"], request.hours, done["muted_until"])
    else:
        after.add_task(account_notices.muted, done["comment"], request.hours, done["muted_until"])
    return {"id": done["id"], "muted_until": done["muted_until"]}


@router.get("/mutes", status_code=status.HTTP_200_OK)
def get_mutes(moderator: dict[str, Any] = Depends(verify_moderator)) -> dict[str, Any]:
    """Who is muted now, the first to end first, with their name (also if their profile is hidden). Admins also get the `email`."""
    try:
        rows = moderation.current_mutes()
        users = account_list.by_id([r["user_id"] for r in rows], _list_all_users) if rows else {}
    except Exception as exc:
        raise _comments_unavailable(exc) from exc
    admin = profiles.is_admin(moderator)

    def view(mute: dict[str, Any], user: dict[str, Any]) -> dict[str, Any]:
        shown = {"id": mute["id"], "name": comments.display_name(user), "created_at": mute["created_at"], "muted_until": mute["muted_until"]}
        return {**shown, "email": user.get("email")} if admin else shown

    return {"mutes": [view(m, users[m["user_id"]]) for m in rows if m["user_id"] in users]}


def _mute_over() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That mute is already over.")


@router.patch("/mutes/{mute_id}", status_code=status.HTTP_200_OK)
def change_mute(
    request: MuteIn, after: BackgroundTasks, mute_id: int = Path(..., ge=1), moderator: dict[str, Any] = Depends(verify_moderator)
) -> dict[str, Any]:
    """Let a mute last this long from now instead. The muted person gets a notice. Returns its `id` and `muted_until`."""
    try:
        mute = mutes.change(moderator["id"], mute_id, request.hours)
    except Exception as exc:
        raise _comments_unavailable(exc) from exc
    if mute is None:
        raise _mute_over()
    after.add_task(account_notices.mute_changed, mute["user_id"], request.hours, mute["muted_until"])
    return {"id": mute_id, "muted_until": mute["muted_until"]}


@router.delete("/mutes/{mute_id}", status_code=status.HTTP_204_NO_CONTENT)
def end_mute(after: BackgroundTasks, mute_id: int = Path(..., ge=1), moderator: dict[str, Any] = Depends(verify_moderator)) -> None:
    """End a mute early. The person gets a notice."""
    try:
        mute = mutes.end(moderator["id"], mute_id)
    except Exception as exc:
        raise _comments_unavailable(exc) from exc
    if mute is None:
        raise _mute_over()
    after.add_task(account_notices.unmuted, mute["user_id"])


# ---------------------------------------------------------------------------
# Hidden profiles
# ---------------------------------------------------------------------------
def _profiles_unavailable(exc: Exception) -> HTTPException:
    logger.error(f"Admin Router Error (hidden profiles): {exc}", exc_info=True)
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Hidden profiles aren't available right now. Please try again in a moment."
    )


@router.get("/profiles/hidden", status_code=status.HTTP_200_OK)
def get_hidden_profiles(moderator: dict[str, Any] = Depends(verify_moderator)) -> dict[str, Any]:
    """Whose profile is hidden, the latest first: their real `name` and the neutral one others see on their comments
    (`shown_as`). Admins also get the `email`."""
    try:
        rows = hidden_profiles.current()
        ids = {r["user_id"] for r in rows}
        users = account_list.by_id(list(ids), _list_all_users) if rows else {}
        public_ids = profiles.public_ids(ids)
    except Exception as exc:
        raise _profiles_unavailable(exc) from exc
    admin = profiles.is_admin(moderator)

    def view(row: dict[str, Any], user: dict[str, Any]) -> dict[str, Any]:
        shown = {
            "public_id": public_ids.get(user["id"]),
            "name": comments.display_name(user),
            "shown_as": profiles.shown_name(user["id"], None),
            "hidden_at": row["created_at"],
        }
        return {**shown, "email": user.get("email")} if admin else shown

    return {"profiles": [view(r, users[r["user_id"]]) for r in rows if r["user_id"] in users]}


def _set_hidden(moderator: dict[str, Any], public_id: UUID, hidden: bool) -> None:
    try:
        hidden_profiles.set_hidden(moderator, str(public_id), hidden)
    except hidden_profiles.HideError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except hidden_profiles.NoSuchProfile as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That account is no longer there.") from exc
    except Exception as exc:
        raise _profiles_unavailable(exc) from exc


@router.put("/profiles/{public_id}/hidden", status_code=status.HTTP_204_NO_CONTENT)
def hide_profile(public_id: UUID, moderator: dict[str, Any] = Depends(verify_moderator)) -> None:
    """Show others a neutral name and no photo for this person: on their comments, also old ones, the leaderboard and
    their card. Refused (409) for yourself, admins and moderators. They get a notice. Doing it twice changes nothing."""
    _set_hidden(moderator, public_id, True)


@router.delete("/profiles/{public_id}/hidden", status_code=status.HTTP_204_NO_CONTENT)
def show_profile(public_id: UUID, moderator: dict[str, Any] = Depends(verify_moderator)) -> None:
    """Show this person's name and photo again, as their account has them now. They get a notice."""
    _set_hidden(moderator, public_id, False)


@router.get("/moderation-log", status_code=status.HTTP_200_OK)
def get_moderation_log(admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """The latest 200 moderation actions, newest first. `actor` did it, `target` wrote the comment or got the role:
    name and email, or null when that account is gone. The comment's text goes with its author's account.
    A role change, a hidden or shown profile, the end of a mute and a changed mute have a `target` but no comment; a mute has `muted_until`.
    An announcement's `comment_text` is its title, an empty line and its message; `target` only if it was for one person.
    What was done to a Community message has its `chat_message_id`, its text as `comment_text`, and the `room_name`, which a
    changed room and a decided request for a room have too."""
    try:
        rows = moderation.latest()
        people = account_list.by_id([i for r in rows for i in (r["actor_id"], r["target_user_id"])], _list_all_users) if rows else {}
        users = {i: user_row(u, 0) for i, u in people.items()}
    except Exception as exc:
        logger.error(f"Admin Router Error (moderation log): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The moderation log is unavailable. Run backend/supabase_moderation_log.sql in Supabase.",
        ) from exc

    def person(user_id: str | None) -> dict[str, Any] | None:
        user = users.get(user_id)
        return {"name": user["full_name"], "email": user["email"]} if user else None

    keep = ("id", "created_at", "action", "external_match_id", "comment_text", "muted_until", "chat_message_id", "room_name")
    return {"entries": [{**{k: r[k] for k in keep}, "actor": person(r["actor_id"]), "target": person(r["target_user_id"])} for r in rows]}


# ---------------------------------------------------------------------------
# Moderators
# ---------------------------------------------------------------------------
def _set_moderator(admin: dict[str, Any], user_id: UUID, on: bool, after: BackgroundTasks) -> dict[str, Any]:
    try:
        changed = roles.set_moderator(admin["id"], str(user_id), on)
    except roles.RoleError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except roles.NoSuchUser as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That account is no longer there.") from exc
    except roles.NotAnAdmin as exc:
        forget_user(admin["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except Exception as exc:
        logger.error(f"Admin Router Error (roles): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="The role couldn't be changed right now. Please try again."
        ) from exc
    finally:
        forget_user(str(user_id))  # the new role counts from their next request
    if not on:  # also if they had no role: so doing it again helps if this failed
        after.add_task(community.moderator_removed)
    if changed:
        after.add_task(account_notices.role_changed, str(user_id), on)
    return {"role": "moderator" if on else "user"}


@router.put("/users/{user_id}/moderator", status_code=status.HTTP_200_OK)
def make_moderator(user_id: UUID, after: BackgroundTasks, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Let someone moderate comments. Refused (409) for yourself, for admins and for someone who is muted or whose profile is hidden.
    They get a notice. Returns their `role`; doing it twice changes nothing."""
    return _set_moderator(admin, user_id, True, after)


@router.delete("/users/{user_id}/moderator", status_code=status.HTTP_200_OK)
def remove_moderator(user_id: UUID, after: BackgroundTasks, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Take the moderator role away again. Refused (409) for yourself and for admins. They get a notice. Returns their `role`."""
    return _set_moderator(admin, user_id, False, after)


# ---------------------------------------------------------------------------
# Announcements
# ---------------------------------------------------------------------------
class AnnouncementIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    audience: announcements.Audience = Field(..., description="`moderators` includes admins.")
    user_id: UUID | None = Field(default=None, description="Only for the audience `user`.")
    title: str = Field(..., description=f"Up to {announcements.MAX_TITLE} characters, plain text.")
    message: str = Field(..., description=f"Up to {announcements.MAX_MESSAGE} characters, plain text.")

    @model_validator(mode="after")
    def one_person_or_a_group(self) -> AnnouncementIn:
        if (self.audience == "user") != (self.user_id is not None):
            raise ValueError("Give a user_id for the audience `user`, and only then.")
        return self


@router.post("/announcements", status_code=status.HTTP_201_CREATED)
def send_announcement(request: AnnouncementIn, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Send a notice to everyone, to all moderators and admins, or to one person. Returns how many `people` it is for.
    The same announcement again within 10 minutes is `already_sent`: nobody gets it twice."""
    user_id = str(request.user_id) if request.user_id else None
    try:
        sent = announcements.send(admin["id"], request.audience, user_id, request.title, request.message, _list_all_users)
    except announcements.AnnouncementError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except roles.NoSuchUser as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That account is no longer there.") from exc
    except roles.NotAnAdmin as exc:
        forget_user(admin["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except Exception as exc:
        logger.error(f"Admin Router Error (announcements): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The announcement couldn't be sent right now. Please try again: nobody gets it twice.",
        ) from exc
    return sent


# ---------------------------------------------------------------------------
# Community
# ---------------------------------------------------------------------------
class CommunityIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    visible_to: community.VisibleTo | None = Field(None, description="`moderators` includes admins.")
    talking: bool | None = Field(None, description="The alert that people are talking.")
    typing: bool | None = Field(None, description="Who is typing in a room.")
    mentions: bool | None = Field(None, description="Mentioning people in a message.")

    @model_validator(mode="after")
    def one_change(self) -> CommunityIn:
        if len(self.model_dump(exclude_none=True)) != 1:
            raise ValueError("Send exactly one change.")
        return self


@router.put("/community", status_code=status.HTTP_200_OK)
def set_community_visibility(request: CommunityIn, after: BackgroundTasks, admin: dict[str, Any] = Depends(verify_admin_user)) -> dict[str, Any]:
    """Change one thing: who can see Community, or switch a part of it on or off for everyone. Returns it.

    `visible_to` counts at once, also for people who are listening to a room. Setting the same again changes nothing.

    `everyone` also invites each user to their favourite club's room, in the background and once: see "Community invitations"
    in GET /admin/jobs. When fewer people can see it than before, the notifications of the invitations go away."""
    try:
        if request.visible_to is None:
            [(name, on)] = request.model_dump(exclude_none=True).items()
            community.set_switch(admin["id"], name, on)
            return {name: on}
        if request.visible_to == "everyone":
            community_invites.opening()
        before = community.set_visible_to(admin["id"], request.visible_to)
    except roles.NotAnAdmin as exc:
        forget_user(admin["id"])
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required.") from exc
    except Exception as exc:
        logger.error(f"Admin Router Error (community): {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Community couldn't be changed right now. Please try again."
        ) from exc
    if request.visible_to == "everyone":
        after.add_task(community_invites.run, get_football_service())
    elif len(community.SEEN_BY[request.visible_to]) < len(community.SEEN_BY[before]):
        after.add_task(community_invites.withdraw)
    return {"visible_to": request.visible_to}
