"""Fill the separate demo Supabase project so DEMO_MODE=1 runs without outside calls.

    cd backend && DEMO_MODE=1 venv/bin/python -m scripts.demo_snapshot [options]

Run it on the demo day: fixtures and the league's week are cached under today's
date. It refuses to run unless DEMO_MODE=1 and DEMO_SUPABASE_URL (with
DEMO_SUPABASE_SERVICE_ROLE_KEY) names a project other than SUPABASE_URL, so it
never writes to the normal project. Football data is fetched live, paced for
football-data.org's free tier, and stored in the demo project's api_cache:

  sign up -> follow -> notification   competitions, the onboarding catalog (--team: squads)
  fixture -> predict -> graded        fixtures around --date, recent results, national teams
  scorecard                           --match: match detail and Highlightly details
  /league                             club Elo seasons, the week's fixtures and the model's picks

--write-demo-league also adds sample players ("Demo fan 1", ...) with picks on the
last --weeks rounds, graded, plus the model's picks for those rounds made with
club Elo from before them. Picks carry a created_at before kick-off and go in
through backend/demo/supabase_demo_seed.sql, which exists only in the demo project.
--clean-demo-league deletes the demo users (their picks go with them) and the
seeded model picks.
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import logging
import os
import random
import secrets
import sys
from collections.abc import Iterator
from datetime import date, datetime, timedelta, timezone
from typing import Any

from dotenv import load_dotenv

logger = logging.getLogger("demo_snapshot")

SPACING_SECONDS = 6.5  # football-data.org free tier: 10 requests a minute
DEMO_EMAIL_DOMAIN = "demo.fifa-iq.invalid"
OUTCOMES = ("home", "draw", "away")
SCORES = {"home": [(1, 0), (2, 0), (2, 1)], "draw": [(0, 0), (1, 1)], "away": [(0, 1), (1, 2), (0, 2)]}


class NotDemoTarget(SystemExit):
    """Refused: the target is not a separate demo project."""


def check_demo_target(env: dict[str, str] | os._Environ[str] = os.environ) -> str:
    """The demo project's URL, or refuse unless DEMO_MODE=1 and DEMO_SUPABASE_URL
    is set, has a service key and differs from SUPABASE_URL."""
    if (env.get("DEMO_MODE") or "").lower() not in ("1", "true", "yes"):
        raise NotDemoTarget("Refusing: set DEMO_MODE=1. This script writes only to the separate demo project.")
    url = (env.get("DEMO_SUPABASE_URL") or "").rstrip("/")
    if not url or not env.get("DEMO_SUPABASE_SERVICE_ROLE_KEY"):
        raise NotDemoTarget("Refusing: set DEMO_SUPABASE_URL and DEMO_SUPABASE_SERVICE_ROLE_KEY for the demo project.")
    if url == (env.get("SUPABASE_URL") or "").rstrip("/"):
        raise NotDemoTarget("Refusing: DEMO_SUPABASE_URL is your normal SUPABASE_URL. Use a separate demo project.")
    return url


@contextlib.contextmanager
def live_providers() -> Iterator[None]:
    """Fetch from the providers while filling the snapshot (DEMO_MODE otherwise forbids it).
    The Supabase client was already created for the demo project, so writes still go there."""
    os.environ["DEMO_MODE"] = "0"
    try:
        yield
    finally:
        os.environ["DEMO_MODE"] = "1"


# -- sample players ---------------------------------------------------------------------
def demo_fan(n: int) -> dict[str, Any]:
    return {
        "email": f"demo-fan-{n}@{DEMO_EMAIL_DOMAIN}",
        "password": secrets.token_urlsafe(24),  # nobody signs in as a sample player
        "email_confirm": True,
        "app_metadata": {"demo": True},
        "user_metadata": {"full_name": f"Demo fan {n}"},
    }


def is_demo_user(user: dict[str, Any]) -> bool:
    return bool((user.get("app_metadata") or {}).get("demo")) and str(user.get("email", "")).endswith("@" + DEMO_EMAIL_DOMAIN)


def fan_pick(rng: random.Random, model_row: dict[str, Any]) -> tuple[str, int | None, int | None]:
    """A plausible fan pick: the result drawn from the model's probabilities, half the time with a score."""
    probs = (model_row["win_prob_home"], model_row["draw_prob"], model_row["win_prob_away"])
    pick = rng.choices(OUTCOMES, weights=probs)[0]
    if rng.random() < 0.5:
        return pick, None, None
    home_goals, away_goals = rng.choice(SCORES[pick])
    return pick, home_goals, away_goals


def graded(row: dict[str, Any], match: dict[str, Any], now: datetime) -> dict[str, Any]:
    from app.services.league import points

    return {
        **row,
        "points": points(row["pick"], row.get("home_goals"), row.get("away_goals"), match),
        "result_home": match["score"]["home"],
        "result_away": match["score"]["away"],
        "graded_at": now.isoformat(),
    }


def seed_rows(
    matches: list[dict[str, Any]], model_rows: dict[int, dict[str, Any]], fan_ids: list[str], now: datetime, seed: int = 7
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Graded model and fan picks for finished matches, each made before kick-off."""
    from app.services.league import kickoff

    rng = random.Random(seed)
    model_out: list[dict[str, Any]] = []
    fan_out: list[dict[str, Any]] = []
    for m in matches:
        row = model_rows.get(m["id"])
        if row is None:
            continue
        start = kickoff(m)
        model_out.append(graded({**row, "created_at": (start - timedelta(days=1)).isoformat()}, m, now))
        for uid in fan_ids:
            if rng.random() < 0.25:  # not every fan picks every match
                continue
            pick, home_goals, away_goals = fan_pick(rng, row)
            made = start - timedelta(hours=rng.randint(1, 72))
            fan = {
                "user_id": uid,
                "external_match_id": m["id"],
                "kickoff": row["kickoff"],
                "competition_code": row["competition_code"],
                "home_team": row["home_team"],
                "away_team": row["away_team"],
                "pick": pick,
                "home_goals": home_goals,
                "away_goals": away_goals,
                "created_at": made.isoformat(),
            }
            fan_out.append(graded(fan, m, now))
    return model_out, fan_out


# -- steps -------------------------------------------------------------------------------
async def paced(label: str, call: Any) -> Any:
    """One provider step, then a pause so the next stays under the free tier's limit."""
    from app.services.providers import ProviderError

    try:
        result = await call
        logger.info("cached: %s", label)
    except ProviderError as exc:
        logger.warning("skipped: %s (%s)", label, exc)
        result = None
    await asyncio.sleep(SPACING_SECONDS)
    return result


async def snapshot(svc: Any, day: date, days: int, match_ids: list[int], team_ids: list[int]) -> None:
    from app.services import league

    await paced("competitions", svc.competitions())
    await paced("onboarding catalog", svc.onboarding_catalog())
    for team_id in team_ids:
        await paced(f"squad {team_id}", svc.catalog_squad(team_id))
    for offset in range(days):  # the Fixtures page asks for a day either side
        d = day + timedelta(days=offset)
        await paced(f"fixtures {d}", svc.matches(d - timedelta(days=1), d + timedelta(days=1), None, None))
    await paced("results", svc.matches(day - timedelta(days=2), day, None, "finished"))
    await paced("live", svc.live())
    await paced("national teams", svc.national_teams())
    for match_id in match_ids:
        await paced(f"match {match_id}", svc.match_detail(match_id))
        await paced(f"match {match_id} details", svc.match_details(match_id))
    now = datetime.now(timezone.utc)
    result = await league.refresh_now(svc, now)
    logger.info("league: club Elo from %s matches, model picks for %s fixtures", result["club_elo_matches"], result["model_picks"])


def demo_users() -> list[dict[str, Any]]:
    from app.routers.admin import _list_all_users

    return [u for u in _list_all_users() if is_demo_user(u)]


def ensure_fans(count: int) -> list[str]:
    from app.database import supabase

    by_email = {u["email"]: u["id"] for u in demo_users()}
    ids = []
    for n in range(1, count + 1):
        attrs = demo_fan(n)
        uid = by_email.get(attrs["email"]) or supabase.auth.admin.create_user(attrs).user.id
        supabase.table("profiles").upsert({"id": str(uid)}, on_conflict="id", ignore_duplicates=True).execute()  # else the league hides their name
        ids.append(str(uid))
    return ids


async def write_demo_league(svc: Any, fans: int, weeks: int) -> None:
    from starlette.concurrency import run_in_threadpool

    from app.database import supabase
    from app.ml.club_elo import ClubElo
    from app.services import league

    now = datetime.now(timezone.utc)
    end = league.round_start(now)
    start = end - timedelta(days=7 * weeks)
    history = await league.club_history_matches(svc, now)  # cached by the snapshot step
    before = ClubElo(league.club_matches(m for m in history if league.kickoff(m) < start))
    data = await paced(
        f"rounds {start.date()} to {end.date()}",
        svc.matches(start.date(), (end - timedelta(days=1)).date(), list(league.LEAGUE_COMPETITIONS), "finished"),
    )
    matches = [m for m in (data or {}).get("matches", []) if m.get("status") == "finished"]
    model_rows = {m["id"]: row for m in matches if (row := league.model_pick(m, before)) is not None}
    fan_ids = await run_in_threadpool(ensure_fans, fans)
    model_out, fan_out = seed_rows(matches, model_rows, fan_ids, now)

    def write() -> None:
        for row in model_out:
            supabase.rpc("demo_seed_model_pick", {"seed": row}).execute()
        for row in fan_out:
            supabase.rpc("demo_seed_league_pick", {"seed": row}).execute()

    await run_in_threadpool(write)
    logger.info("demo league: %d fans, %d model picks, %d fan picks over %d matches", len(fan_ids), len(model_out), len(fan_out), len(matches))


def clean_demo_league() -> None:
    from app.database import supabase

    users = demo_users()
    for u in users:
        supabase.auth.admin.delete_user(u["id"])  # their picks go by cascade
    removed = supabase.rpc("demo_clean_league", {}).execute().data
    logger.info("removed %d demo users and %s seeded model picks", len(users), removed)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--date", type=date.fromisoformat, default=None, help="demo day (default today, UTC)")
    parser.add_argument("--days", type=int, default=3, help="fixture days to cache from --date (default 3)")
    parser.add_argument("--match", type=int, action="append", default=[], help="match id for the scorecard flow (repeatable)")
    parser.add_argument("--team", type=int, action="append", default=[], help="team id whose squad to cache (repeatable)")
    parser.add_argument("--write-demo-league", action="store_true", help="add sample players and graded picks")
    parser.add_argument("--fans", type=int, default=8, help="sample players (default 8)")
    parser.add_argument("--weeks", type=int, default=2, help="past rounds to seed (default 2)")
    parser.add_argument("--clean-demo-league", action="store_true", help="delete the demo users, their picks and seeded model picks")
    args = parser.parse_args(argv)

    load_dotenv()
    demo_url = check_demo_target()  # before any app import, which connects to Supabase
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

    from app.database import supabase

    if str(supabase.supabase_url).rstrip("/") != demo_url:
        sys.exit("Refusing: the Supabase client is not connected to DEMO_SUPABASE_URL.")
    if args.clean_demo_league:
        clean_demo_league()
        return

    from app.services.football import get_football_service

    async def run() -> None:
        svc = get_football_service()
        with live_providers():
            await snapshot(svc, args.date or datetime.now(timezone.utc).date(), args.days, args.match, args.team)
            if args.write_demo_league:
                await write_demo_league(svc, args.fans, args.weeks)

    asyncio.run(run())


if __name__ == "__main__":
    main()
