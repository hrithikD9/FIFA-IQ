"""Fan vs AI prediction league.

Users pick the result (optionally the exact score) of upcoming fixtures before
kick-off: 3 points for the exact score, 1 for the correct result. The FIFA-IQ
model picks every fixture too: the deep-learning model for international matches,
club Elo (app/ml/club_elo.py) for club matches. Its score pick is the most common
final score among past matches with the same result and a similar rating gap.

Seasons run from 1 August; rounds are Monday-to-Sunday UTC weeks. The model
picks every fixture and fans pick some, so the leaderboard ranks by points per
graded pick (from MIN_GRADED_TO_RANK picks), and "you vs the model" compares
points only on the matches you picked.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from typing import Any, AsyncIterator, Awaitable, Callable, Iterable
from weakref import WeakKeyDictionary

from app.database import supabase
from app.ml.club_elo import ClubElo, ClubMatch, likely_score
from app.services import jobs
from app.services.grading import OUTCOMES, grade, predicted_outcome, split_percents
from app.services.paging import all_rows, chunks
from app.services.predictor import UnsupportedTeamError, get_predictor
from app.services.providers import ProviderError, ProviderNotFound, ProviderRateLimited

logger = logging.getLogger(__name__)

CLUB_COMPETITIONS = ("PD", "PL", "BL1", "SA", "FL1", "CL")
LEAGUE_COMPETITIONS = (*CLUB_COMPETITIONS, "WC", "EC")
LOOKAHEAD_DAYS = 7
CLUB_SEASONS_BACK = 3
CLUB_ELO_REFRESH = timedelta(hours=20)
CLUB_MODEL = "club-elo-1"
MODEL_NAME = "FIFA-IQ model"
NAMES_TTL_SECONDS = 600
STANDINGS_TTL_SECONDS = 60
MIN_GRADED_TO_RANK = 10
LATE_GRADE_AFTER = timedelta(hours=2)  # a match this long after kick-off has usually finished
LATE_GRADE_LIMIT = 10  # matches checked at a time
NO_RESULT_RETRY = timedelta(hours=6)  # when to look again at a match that was postponed, cancelled or moved
REFRESH_SPACING_SECONDS = 6.5  # on-demand refresh: stay under football-data's 10 requests a minute


class PickLocked(Exception):
    """The match has kicked off (or is no longer scheduled)."""


# -- calendar -----------------------------------------------------------------------
def season_start(now: datetime) -> datetime:
    year = now.year if now.month >= 8 else now.year - 1
    return datetime(year, 8, 1, tzinfo=timezone.utc)


def round_start(now: datetime) -> datetime:
    day = now.astimezone(timezone.utc).date()
    monday = day - timedelta(days=day.weekday())
    return datetime(monday.year, monday.month, monday.day, tzinfo=timezone.utc)


def kickoff(match: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(str(match["utc_date"]).replace("Z", "+00:00"))


def is_locked(match: dict[str, Any], now: datetime) -> bool:
    return match.get("status") != "scheduled" or kickoff(match) <= now


# -- scoring --------------------------------------------------------------------------
def points(pick: str, home_goals: int | None, away_goals: int | None, match: dict[str, Any]) -> int | None:
    """3 for the exact score, 1 for the correct result, 0 otherwise; None until the match is finished."""
    g = grade(*(1.0 if o == pick else 0.0 for o in OUTCOMES), match)
    if g["status"] != "graded":
        return None
    if home_goals is not None and (home_goals, away_goals) == (g["score"]["home"], g["score"]["away"]):
        return 3
    return 1 if g["correct"] else 0


# -- club Elo ---------------------------------------------------------------------------
_club: dict[str, Any] = {"elo": None, "built_at": None}


def club_matches(matches: Iterable[dict[str, Any]]) -> list[ClubMatch]:
    """Finished normalized matches (see football.normalize_match) as Elo inputs."""
    out = []
    for m in matches:
        score = m.get("score") or {}
        if m.get("status") != "finished" or score.get("home") is None or score.get("away") is None:
            continue
        out.append(ClubMatch(kickoff(m).date(), m["home_team"]["id"], m["away_team"]["id"], score["home"], score["away"]))
    return out


def get_club_elo() -> ClubElo | None:
    return _club["elo"]


def club_elo_due(now: datetime) -> bool:
    return _club["built_at"] is None or now - _club["built_at"] >= CLUB_ELO_REFRESH


async def _club_seasons(svc: Any, now: datetime, pause: Callable[[], Awaitable[None]] | None) -> AsyncIterator[list[dict[str, Any]]]:
    """Normalized matches of the last seasons and the current one, one season at a time."""
    current = now.year if now.month >= 8 else now.year - 1
    for code in CLUB_COMPETITIONS:
        for season in range(current - CLUB_SEASONS_BACK, current):
            yield await svc.season_matches(code, season)
            if pause:
                await pause()
        yield await svc.competition_matches(code, remember=False)


async def club_history_matches(svc: Any, now: datetime, pause: Callable[[], Awaitable[None]] | None = None) -> list[dict[str, Any]]:
    """Normalized matches of the last seasons and the current one, for club Elo."""
    return [m async for season in _club_seasons(svc, now, pause) for m in season]


async def refresh_club_elo(svc: Any, now: datetime, pause: Callable[[], Awaitable[None]] | None = None) -> None:
    """Rebuild club ratings from the last seasons and the current one. A provider
    error leaves the previous ratings in place (cached seasons make the retry cheap).
    Each season is reduced to Elo inputs as it arrives, so the full match lists are
    never all held at once."""
    inputs: list[ClubMatch] = []
    count = 0
    async for season in _club_seasons(svc, now, pause):
        inputs += club_matches(season)
        count += len(season)
    _club["elo"] = ClubElo(inputs)
    _club["built_at"] = now
    logger.info("League: club Elo rebuilt from %d matches", count)


@lru_cache(maxsize=2)
def _international_history(before: date | None = None) -> list[tuple[float, int, int]]:
    """(home expected score, goals) of international matches since 2000, pre-match Elo.
    With ``before``, only the matches played before that day."""
    from app.services.on_this_day import _matches_by_day

    return [
        (m["expected_home"], m["home_goals"], m["away_goals"])
        for day in _matches_by_day().values()
        for m in day
        if m["date"] >= "2000" and (before is None or m["date"] < before.isoformat())
    ]


# -- the model's pick ---------------------------------------------------------------------
def model_pick(match: dict[str, Any], elo: ClubElo | None = None, before: date | None = None) -> dict[str, Any] | None:
    """The model's pick for a fixture, or None if it can't predict it. ``elo``
    replaces the current club ratings (the demo seed uses ratings from before a round).
    With ``before``, an international match is picked from the matches played before that day only."""
    home, away = match["home_team"], match["away_team"]
    code = (match.get("competition") or {}).get("code")
    if match.get("is_international"):
        predictor = get_predictor()
        if not hasattr(predictor, "engine"):
            return None
        try:
            p = predictor.predict(home["name"], away["name"], neutral=True, match_type="world_cup" if code == "WC" else "tournament", as_of=before)
        except UnsupportedTeamError:
            return None
        from app.services.on_this_day import _expected_home

        probs = (p["home_win"], p["draw"], p["away_win"])
        expected = _expected_home(p["factors"]["elo_home"], p["factors"]["elo_away"], True)
        history, model, explanation = _international_history(before), predictor.info.version, p["insight"]
    else:
        elo = elo or get_club_elo()
        if elo is None:
            return None
        probs = elo.probabilities(home["id"], away["id"])
        expected = elo.expected(home["id"], away["id"])
        history, model = elo.history, CLUB_MODEL
        explanation = _club_explanation(elo, home, away, probs)
    pick = predicted_outcome(*probs)
    home_goals, away_goals = likely_score(pick, expected, history)
    return {
        **_fixture_columns(match),
        "model": model,
        "win_prob_home": round(probs[0], 4),
        "draw_prob": round(probs[1], 4),
        "win_prob_away": round(probs[2], 4),
        "pick": pick,
        "home_goals": home_goals,
        "away_goals": away_goals,
        "explanation": explanation,
    }


# -- a finished match for the homepage ------------------------------------------------------
_finished: WeakKeyDictionary[Any, dict[str, Any] | None] = WeakKeyDictionary()  # per predictor: a newer dataset brings a new one


def finished_example() -> dict[str, Any] | None:
    """The 2026 World Cup semi-final England v Argentina: the model's League pick from the matches
    played before that day, the result and the points the pick is worth. None without the
    match in the dataset, or with the baseline model."""
    predictor = get_predictor()
    if not hasattr(predictor, "engine"):
        return None
    if predictor not in _finished:
        _finished[predictor] = _finished_example(predictor.engine)
    return _finished[predictor]


def _finished_example(engine: Any) -> dict[str, Any] | None:
    day = date(2026, 7, 15)
    played = next(
        (m for m in engine.matches_on(day) if (m.home, m.away, m.tournament) == ("England", "Argentina", "FIFA World Cup")), None
    )
    if played is None:
        return None
    winner = OUTCOMES[played.outcome]
    match = {
        "id": None,
        "utc_date": day.isoformat(),
        "is_international": True,
        "competition": {"code": "WC"},
        "home_team": {"name": played.home},
        "away_team": {"name": played.away},
        "status": "finished",
        "score": {"home": played.home_goals, "away": played.away_goals, "winner": winner},
    }
    row = model_pick(match, before=day)
    if row is None:
        return None
    return {
        "title": "World Cup semi-final",
        "date": day.isoformat(),
        "home_team": played.home,
        "away_team": played.away,
        "prediction": {"home": row["win_prob_home"], "draw": row["draw_prob"], "away": row["win_prob_away"]},
        "pick": row["pick"],
        "pick_score": {"home": row["home_goals"], "away": row["away_goals"]},
        "result": {"home": played.home_goals, "away": played.away_goals},
        "points": points(row["pick"], row["home_goals"], row["away_goals"], match),
        "exact_points": points(winner, played.home_goals, played.away_goals, match),
    }


def _team_name(team: dict[str, Any]) -> str:
    return team.get("short_name") or team["name"]


def _club_explanation(elo: ClubElo, home: dict[str, Any], away: dict[str, Any], probs: tuple[float, float, float]) -> str:
    home_first = probs[0] >= probs[2]
    fav, dog = (home, away) if home_first else (away, home)
    rating = f"{_team_name(fav)} are rated {round(elo.rating(fav['id']))} on club Elo against {round(elo.rating(dog['id']))}"
    venue = ", plus home advantage" if home_first else ", despite playing away"
    shown = split_percents(*probs)
    return f"{rating}{venue}: {shown[0] if home_first else shown[2]}% to win, {shown[1]}% for a draw."


def _fixture_columns(match: dict[str, Any]) -> dict[str, Any]:
    return {
        "external_match_id": match["id"],
        "kickoff": match["utc_date"],
        "competition_code": (match.get("competition") or {}).get("code"),
        "home_team": match["home_team"]["name"],
        "away_team": match["away_team"]["name"],
    }


# -- database (synchronous: call through run_in_threadpool) ---------------------------------
def model_picks_for(match_ids: list[int]) -> dict[int, dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for chunk in chunks(match_ids):
        rows += supabase.table("league_model_picks").select("*").in_("external_match_id", chunk).execute().data or []
    return {r["external_match_id"]: r for r in rows}


def user_picks_for(user_id: str, match_ids: list[int]) -> dict[int, dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for chunk in chunks(match_ids):
        rows += (
            supabase.table("league_picks").select("*").eq("user_id", user_id).in_("external_match_id", chunk).execute().data
            or []
        )
    return {r["external_match_id"]: r for r in rows}


def ensure_model_picks(matches: list[dict[str, Any]], now: datetime) -> dict[int, dict[str, Any]]:
    """The model's stored picks for these fixtures, adding any missing ones that are still open."""
    league = [m for m in matches if (m.get("competition") or {}).get("code") in LEAGUE_COMPETITIONS]
    stored = model_picks_for([m["id"] for m in league])
    for m in league:
        if m["id"] in stored or is_locked(m, now):
            continue
        row = model_pick(m)
        if row is None:
            continue
        try:  # one at a time: a fixture that kicks off meanwhile is refused by the lock trigger
            supabase.table("league_model_picks").upsert(row, on_conflict="external_match_id", ignore_duplicates=True).execute()
            stored[m["id"]] = row
        except Exception as exc:
            logger.warning("League: model pick for match %s not saved (%s)", m["id"], exc)
    return stored


def save_pick(user_id: str, match: dict[str, Any], pick: str, home_goals: int | None, away_goals: int | None) -> dict[str, Any]:
    row = {**_fixture_columns(match), "user_id": user_id, "pick": pick, "home_goals": home_goals, "away_goals": away_goals}
    try:
        resp = supabase.table("league_picks").upsert(row, on_conflict="user_id,external_match_id").execute()
    except Exception as exc:
        if "locked" in str(exc):
            raise PickLocked() from exc
        raise
    return (resp.data or [row])[0]


def grade_matches(finished: dict[int, dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    """Score ungraded user and model picks for finished matches. Returns the graded user picks."""
    graded_users: list[dict[str, Any]] = []
    ids = [i for i, m in finished.items() if (m.get("competition") or {}).get("code") in LEAGUE_COMPETITIONS]
    for table, key in (("league_picks", "id"), ("league_model_picks", "external_match_id")):
        for chunk in chunks(ids):
            rows = all_rows(lambda: supabase.table(table).select("*").in_("external_match_id", chunk).is_("graded_at", "null").order(key))
            for r in rows:
                m = finished[r["external_match_id"]]
                pts = points(r["pick"], r.get("home_goals"), r.get("away_goals"), m)
                if pts is None:
                    continue
                update = {"points": pts, "result_home": m["score"]["home"], "result_away": m["score"]["away"], "graded_at": now.isoformat()}
                supabase.table(table).update(update).eq(key, r[key]).execute()
                if table == "league_picks":
                    graded_users.append({**r, **update})
    return graded_users


def graded_since(when: datetime) -> list[dict[str, Any]]:
    """The user picks graded from this time on."""
    return all_rows(lambda: supabase.table("league_picks").select("*").gte("graded_at", when.isoformat()).order("id"))


_names: dict[str, Any] = {"at": 0.0, "by_id": {}}


def forget_names() -> None:
    """Drop the cached names, so a profile change shows on the next leaderboard request."""
    _names["at"] = float("-inf")


def _display_names() -> dict[str, dict[str, Any]]:
    """User id -> {name, avatar_url, public_id} other players see (leaderboard name or full name,
    never the email; "Anonymous fan" and no photo when hidden, by themselves or a moderator, or when the settings can't be loaded). Cached briefly."""
    if time.monotonic() - _names["at"] > NAMES_TTL_SECONDS:
        from app.routers.admin import _list_all_users
        from app.services import profiles

        users = _list_all_users()
        try:
            rows, hidden = profiles.profiles_by_id(), profiles.hidden_ids()
        except Exception as exc:
            logger.warning("League: names hidden, the profile settings couldn't be loaded (%r)", exc)
            return {u["id"]: profiles.leaderboard_identity(u, None) for u in users}  # not kept: tried again next time
        _names["by_id"] = {u["id"]: profiles.leaderboard_identity(u, rows.get(u["id"]), u["id"] in hidden) for u in users}
        _names["at"] = time.monotonic()
    return _names["by_id"]


def leaderboard(user_id: str, now: datetime) -> dict[str, Any]:
    board = _board(now, _display_names)
    for e in (*board["ranked"], *board["unranked"]):
        e["is_you"] = e.pop("user_id") == user_id
    return board


_standings: dict[str, Any] = {"at": float("-inf"), "by_id": {}}


def standing(user_id: str, now: datetime) -> dict[str, Any] | None:
    """One player's row of the leaderboard, from a copy kept for STANDINGS_TTL_SECONDS. None without picks this season.
    Without names: loading everyone's accounts and settings for them made the first fan card slow, and a card has its own."""
    if time.monotonic() - _standings["at"] > STANDINGS_TTL_SECONDS:
        board = _board(now, dict)
        _standings["by_id"] = {e["user_id"]: e for e in (*board["ranked"], *board["unranked"])}
        _standings["at"] = time.monotonic()
    return _standings["by_id"].get(user_id)


def _board(now: datetime, load_names: Callable[[], dict[str, dict[str, Any]]]) -> dict[str, Any]:
    """The leaderboard with user ids, which must not leave the backend. No rank depends on a name."""
    season, rnd = season_start(now), round_start(now)
    params = {"season_start": season.isoformat(), "round_start": rnd.isoformat()}
    rows = all_rows(lambda: supabase.rpc("league_leaderboard", params).order("user_id"))
    names = load_names()
    entries = []
    for r in rows:
        uid = r.get("user_id")
        who = {} if r["is_model"] else names.get(uid) or {}
        entries.append(
            {
                "name": MODEL_NAME if r["is_model"] else who.get("name") or f"Fan {str(uid)[:4]}",
                "avatar_url": who.get("avatar_url"),
                "is_model": bool(r["is_model"]),
                "public_id": who.get("public_id"),
                "user_id": uid,
                **{k: int(r[k]) for k in ("points", "round_points", "exact", "correct", "graded", "picks")},
            }
        )
    for e in entries:
        e["points_per_pick"] = round(e["points"] / e["graded"], 2) if e["graded"] else None
    ranked = sorted(
        (e for e in entries if e["graded"] >= MIN_GRADED_TO_RANK),
        key=lambda e: (-e["points_per_pick"], -e["points"], -e["exact"], e["name"]),
    )
    for i, e in enumerate(ranked):
        same = i and (e["points_per_pick"], e["points"]) == (ranked[i - 1]["points_per_pick"], ranked[i - 1]["points"])
        e["rank"] = ranked[i - 1]["rank"] if same else i + 1
    unranked = sorted(
        (e for e in entries if e["graded"] < MIN_GRADED_TO_RANK), key=lambda e: (-e["graded"], -e["points"], e["name"])
    )
    for e in unranked:
        e["rank"] = None
    return {
        "season_start": season.date().isoformat(),
        "round_start": rnd.date().isoformat(),
        "min_graded": MIN_GRADED_TO_RANK,
        "ranked": ranked,
        "unranked": unranked,
    }


def head_to_head(user_id: str, now: datetime) -> dict[str, int]:
    """You and the model, scored only on the graded matches you picked this season."""
    params = {"target_user": user_id, "season_start": season_start(now).isoformat()}
    row = (supabase.rpc("league_head_to_head", params).execute().data or [{}])[0]
    return {"matches": int(row.get("matches") or 0), "you": int(row.get("user_points") or 0), "model": int(row.get("model_points") or 0)}


_no_result: dict[int, datetime] = {}  # match id -> when to look at it again


def ungraded_match_ids(now: datetime) -> list[int]:
    """The latest matches that should be over but still have ungraded picks, without those known to have no result."""
    cutoff = (now - LATE_GRADE_AFTER).isoformat()
    kickoffs: dict[int, str] = {}
    for table, key in (("league_picks", "id"), ("league_model_picks", "external_match_id")):
        rows = all_rows(lambda: supabase.table(table).select("external_match_id, kickoff").is_("graded_at", "null").lt("kickoff", cutoff).order(key))
        kickoffs |= {r["external_match_id"]: r["kickoff"] for r in rows}
    waiting = [i for i in kickoffs if i not in _no_result or _no_result[i] <= now]
    return sorted(waiting, key=lambda i: (kickoffs[i], i), reverse=True)[:LATE_GRADE_LIMIT]


def _may_finish_soon(match: dict[str, Any], now: datetime) -> bool:
    """False if it was postponed, cancelled, moved to another day, or ended without a score."""
    return match.get("status") in ("live", "halftime") or (match.get("status") == "scheduled" and kickoff(match) <= now)


async def grade_late(svc: Any, now: datetime) -> list[dict[str, Any]]:
    """Grade picks the notifier hasn't graded yet. Matches come through the football
    cache, so an already-cached result costs no provider request. Returns graded user picks."""
    from starlette.concurrency import run_in_threadpool

    finished: dict[int, dict[str, Any]] = {}
    for mid in await run_in_threadpool(ungraded_match_ids, now):
        try:
            match = await svc.match(mid)
        except ProviderNotFound:
            _no_result[mid] = now + NO_RESULT_RETRY
            continue
        except ProviderError:
            continue
        if points("home", None, None, match) is not None:
            finished[mid] = match
        elif not _may_finish_soon(match, now):
            _no_result[mid] = now + NO_RESULT_RETRY
    return await run_in_threadpool(grade_matches, finished, now) if finished else []


async def refresh_now(svc: Any, now: datetime) -> dict[str, int]:
    """The notifier's league step on demand: rebuild club Elo, then record the model's
    picks for the coming week's fixtures. Paced for the free tier on a cold cache."""
    from starlette.concurrency import run_in_threadpool

    async def pause() -> None:
        if REFRESH_SPACING_SECONDS:
            await asyncio.sleep(REFRESH_SPACING_SECONDS)

    await refresh_club_elo(svc, now, pause)
    today = now.date()
    data = await svc.matches(today, today + timedelta(days=LOOKAHEAD_DAYS), list(LEAGUE_COMPETITIONS), "scheduled")
    picks = await run_in_threadpool(ensure_model_picks, data["matches"], now)
    elo = get_club_elo()
    return {"club_elo_matches": len(elo.history) if elo else 0, "model_picks": len(picks)}


async def refresh_and_record(svc: Any, now: datetime) -> dict[str, int]:
    """refresh_now, with the outcome recorded for the admin dashboard's job status."""
    from starlette.concurrency import run_in_threadpool

    try:
        result = await refresh_now(svc, now)
    except Exception as exc:
        if isinstance(exc, ProviderError):
            reason = "rate limit" if isinstance(exc, ProviderRateLimited) else "provider unavailable"
        else:
            reason = type(exc).__name__
        await run_in_threadpool(jobs.record, jobs.LEAGUE, "failed", f"Manual refresh failed ({reason})")
        raise
    detail = f"Manual refresh: club Elo from {result['club_elo_matches']:,} matches; model picks for {result['model_picks']} fixtures"
    await run_in_threadpool(jobs.record, jobs.LEAGUE, "ok", detail)
    return result


def last_round(user_id: str, now: datetime, teams: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Your picks and the model's for the previous round's matches, with results and points. `teams`: see FootballService.saved_teams."""
    end = round_start(now)
    start = end - timedelta(days=7)

    def window(query: Any) -> list[dict[str, Any]]:
        return query.gte("kickoff", start.isoformat()).lt("kickoff", end.isoformat()).order("kickoff").execute().data or []

    mine = {r["external_match_id"]: r for r in window(supabase.table("league_picks").select("*").eq("user_id", user_id))}
    model = {r["external_match_id"]: r for r in window(supabase.table("league_model_picks").select("*"))}
    matches = []
    for mid in sorted(set(mine) | set(model), key=lambda i: (mine.get(i) or model[i])["kickoff"]):
        base = mine.get(mid) or model[mid]
        graded = base if base.get("graded_at") else (model.get(mid) or {})
        matches.append(
            {
                "external_match_id": mid,
                "kickoff": base["kickoff"],
                "home_team": base["home_team"],
                "away_team": base["away_team"],
                "home": teams.get(base["home_team"]),  # crest and short name, or None
                "away": teams.get(base["away_team"]),
                "result": {"home": graded["result_home"], "away": graded["result_away"]} if graded.get("graded_at") else None,
                "you": pick_view(mine.get(mid)),
                "model": pick_view(model.get(mid)),
            }
        )
    return {"start": start.date().isoformat(), "end": (end - timedelta(days=1)).date().isoformat(), "matches": matches}


def pick_view(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if row is None:
        return None
    score = {"home": row["home_goals"], "away": row["away_goals"]} if row.get("home_goals") is not None else None
    return {"pick": row["pick"], "score": score, "points": row.get("points")}
