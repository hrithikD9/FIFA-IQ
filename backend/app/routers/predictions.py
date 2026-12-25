from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException, status
from starlette.concurrency import run_in_threadpool

from app.core.rate_limit import RateLimiter
from app.core.security import get_current_user
from app.database import supabase
from app.models.match import Match
from app.models.prediction import (
    Prediction,
    PredictionComputeRequest,
    PredictionComputeResponse,
    PredictionSaveRequest,
    WhatIfRequest,
)
from app.models.team import Team
from app.services.football import get_football_service
from app.services.grading import grade, summarize
from app.services.paging import all_rows
from app.services.predictor import BASELINE_TEAM_METRICS, UnsupportedTeamError, get_predictor
from app.services.providers import ProviderError

router = APIRouter()
logger = logging.getLogger(__name__)

# Team rows created on save carry the baseline ratings in their xg_avg /
# possession_avg columns (kept for the admin teams view).
INTERNATIONAL_TEAM_METRICS: dict[str, dict[str, Any]] = {
    key: {"league": "International", "xg_avg": m["xg_avg"], "possession_avg": m["possession_avg"]}
    for key, m in BASELINE_TEAM_METRICS.items()
}


def _metrics_for(name: str) -> dict[str, Any] | None:
    return INTERNATIONAL_TEAM_METRICS.get(name.strip().lower())


def _needs_metrics(team: Team) -> bool:
    """True when a team row has no usable analytics signal (freshly created placeholder)."""
    return (team.xg_avg or 0) <= 0 or (team.possession_avg or 0) <= 0


def _validate_team(payload: dict[str, Any]) -> Team:
    return Team.model_validate(payload)


def _validate_match(payload: dict[str, Any]) -> Match:
    return Match.model_validate(payload)


def _validate_prediction(payload: dict[str, Any]) -> Prediction:
    return Prediction.model_validate(payload)


@router.get("/", response_model=list[Prediction], status_code=status.HTTP_200_OK, tags=["Legacy (deprecated)"], deprecated=True)
def get_all_predictions(
    current_user: dict[str, Any] = Depends(get_current_user),
) -> list[Prediction]:
    """Fetch only predictions owned by the authenticated user."""
    try:
        response = (
            supabase.table("predictions")
            .select("*")
            .eq("user_id", current_user["id"])
            .order("match_id")
            .execute()
        )
        prediction_rows = cast(list[dict[str, Any]], response.data or [])
        return [_validate_prediction(row) for row in prediction_rows]
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Predictions Router Error: {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Something went wrong on the server. Please try again.",
        ) from exc


def _history_rows(user_id: str) -> list[dict[str, Any]]:
    """The user's predictions, newest first, with their match and team rows (database reads only)."""
    prediction_rows = all_rows(
        lambda: supabase.table("predictions").select("*").eq("user_id", user_id).order("created_at", desc=True).order("id")
    )

    if not prediction_rows:
        return []

    match_ids = sorted({row["match_id"] for row in prediction_rows if row.get("match_id") is not None})
    match_rows: list[dict[str, Any]] = []
    for i in range(0, len(match_ids), 100):
        match_rows += supabase.table("matches").select("*").in_("id", match_ids[i : i + 100]).execute().data or []
    matches_by_id = {row["id"]: row for row in match_rows}

    team_ids = sorted(
        {
            team_id
            for row in match_rows
            for team_id in (row.get("home_team_id"), row.get("away_team_id"))
            if team_id is not None
        }
    )
    teams_res = supabase.table("teams").select("*").in_("id", team_ids).execute() if team_ids else None
    team_rows = cast(list[dict[str, Any]], (teams_res.data if teams_res else []) or [])
    teams_by_id = {row["id"]: row for row in team_rows}

    history: list[dict[str, Any]] = []
    for row in prediction_rows:
        match_data = matches_by_id.get(row.get("match_id")) or {}
        home_team = teams_by_id.get(match_data.get("home_team_id"))
        away_team = teams_by_id.get(match_data.get("away_team_id"))

        history.append(
            {
                **row,
                "match": match_data or None,
                "home_team": home_team,
                "away_team": away_team,
            }
        )
    return history


@router.get("/history", status_code=status.HTTP_200_OK)
async def get_prediction_history(
    current_user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """Return all predictions created by the authenticated user, newest first.

    Each prediction record is enriched with its match and home/away team details.
    """
    try:
        user_id = current_user["id"]
        logger.info(f"Fetching prediction history for user_id: {user_id}")

        history = await run_in_threadpool(_history_rows, user_id)

        # Predictions linked to a real fixture are graded once it has finished.
        for item, result in zip(history, await _grade_rows(history)):
            item["grade"] = result

        logger.info(f"Returned {len(history)} prediction history records for user_id: {user_id}")
        return history
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Predictions Router Error: {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Something went wrong on the server. Please try again.",
        ) from exc


def _fetch_or_create_team(name: str) -> Team:
    """Return an existing team by name (case-insensitive), creating a minimal record if absent.

    This deliberately fetches first and inserts only when no row exists instead of
    relying on a database ``ON CONFLICT`` upsert. The live ``teams`` table may not
    yet carry the ``teams_name_unique`` constraint, which would otherwise trigger
    PostgreSQL error ``42P10`` during ``POST /predictions/compute``.

    When the team is one of the known international sides, its curated analytics
    metrics are persisted on creation so subsequent predictions are reproducible.
    """
    metrics = _metrics_for(name)
    existing = supabase.table("teams").select("*").ilike("name", name).execute()
    existing_rows = cast(list[dict[str, Any]], existing.data or [])

    if existing_rows:
        team = _validate_team(existing_rows[0])
        if metrics and _needs_metrics(team):
            # Self-heal rows previously created with placeholder (zero) metrics.
            supabase.table("teams").update(metrics).eq("id", team.id).execute()
            return team.model_copy(update=metrics)
        return team

    # No matching row -> insert a fresh one (no upsert, so no unique-constraint
    # dependency on teams.name). The live teams table enforces league NOT NULL,
    # so always supply a league value (curated metrics override it when present).
    create_payload: dict[str, Any] = {"name": name, "league": "International"}
    if metrics:
        create_payload.update(metrics)

    created = supabase.table("teams").insert(create_payload).execute()
    created_rows = cast(list[dict[str, Any]], created.data or [])

    if not created_rows:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Unable to resolve team '{name}'.",
        )

    return _validate_team(created_rows[0])


def _create_match(home_team_id: int, away_team_id: int, external_match_id: int | None = None) -> Match:
    """A match row for a prediction: one per real fixture (keyed on its football-data id),
    else a new row for every manual prediction, so saved predictions never overwrite each other.
    A fixture's row is shared by everyone who predicted it, so an existing one is never changed."""
    row: dict[str, Any] = {"home_team_id": home_team_id, "away_team_id": away_team_id}
    if external_match_id is None:
        created = supabase.table("matches").insert(row).execute()
    else:
        row["external_match_id"] = external_match_id
        created = supabase.table("matches").upsert(row, on_conflict="external_match_id", ignore_duplicates=True).execute()
        if not created.data:  # already there
            created = supabase.table("matches").select("*").eq("external_match_id", external_match_id).limit(1).execute()
    created_rows = cast(list[dict[str, Any]], created.data or [])

    if not created_rows:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to create match record for prediction.",
        )

    return _validate_match(created_rows[0])


def _unsupported(exc: UnsupportedTeamError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=f"Not supported by the current model yet: {', '.join(exc.teams)}.",
    )


def _same_team(home: str, away: str) -> None:
    if home.strip().lower() == away.strip().lower():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Home and away teams must be different.",
        )


def _check_fixture(match: dict[str, Any], home: str, away: str) -> None:
    """Refuse a prediction whose teams (the model's spelling) aren't the fixture's, in the same order."""
    predictor = get_predictor()
    names = [(match.get(side) or {}).get("name") for side in ("home_team", "away_team")]
    if not all(names):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="This fixture's teams aren't known yet. Try again once they are.",
        )
    if [predictor.canonical_name(n) if predictor.supports(n) else None for n in names] != [home, away]:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"This fixture is {names[0]} vs {names[1]}. Open the prediction from the fixture again to save it.",
        )


def _as_of(home: str, away: str, kickoff: datetime | None) -> Any:
    """Cut-off date for the model's inputs. None means "now" (latest data). For a
    fixture that has already kicked off, the day of the match, so the forecast only
    uses what was known beforehand."""
    if kickoff is None:
        return None
    kickoff = kickoff if kickoff.tzinfo else kickoff.replace(tzinfo=timezone.utc)
    if kickoff > datetime.now(timezone.utc):
        return None
    context = getattr(get_predictor(), "fixture_context", None)
    return context(home, away, kickoff)[0] if context else kickoff.date()


def _saved_before_kick_off(row: dict[str, Any], match: dict[str, Any], kickoff: datetime) -> bool:
    """Whether the match has started and `row` was first saved before that, so it can't be replaced.

    Judged on the fixture's current kick-off: a match moved to a later date is open again until
    then. A postponed or cancelled match hasn't started, although its old kick-off may be past.
    """
    status_ = match["status"]
    started = status_ in ("live", "halftime", "suspended", "finished") or (
        status_ == "scheduled" and kickoff <= datetime.now(timezone.utc)
    )
    return started and datetime.fromisoformat(row["created_at"]) < kickoff


def _predict(request: Any, kickoff: datetime | None) -> dict[str, Any]:
    return get_predictor().predict(
        request.home_team,
        request.away_team,
        neutral=request.neutral,
        match_type=request.match_type,
        as_of=_as_of(request.home_team, request.away_team, kickoff),
    )


def _data_up_to(predictor: Any) -> str | None:
    """Date of the last match in the dataset the model's features come from (None for the baseline)."""
    engine = getattr(predictor, "engine", None)
    return engine.last_day.isoformat() if engine else None


def _data_from(predictor: Any) -> str | None:
    """Date of the first match in the model's dataset (None for the baseline)."""
    engine = getattr(predictor, "engine", None)
    return engine.matches[0].day.isoformat() if engine else None


@router.get("/summary", status_code=status.HTTP_200_OK)
async def model_summary() -> dict[str, Any]:
    """Public model card for the homepage: the active model, how it was tested and
    one worked example (the latest World Cup final, predicted from pre-match data).
    Local only: no external API calls."""
    predictor = get_predictor()
    meta = getattr(predictor, "meta", None)
    summary: dict[str, Any] = {
        "model": predictor.info.__dict__,
        "teams": len(predictor.supported_teams()),
        "data_up_to": _data_up_to(predictor),
    }
    if not meta:
        return summary
    summary["evaluation"] = {
        "test": "2026 FIFA World Cup (104 matches, none used in training)",
        "training_cutoff": meta["training_cutoff"],
        "data_last_match": meta["data_last_match"],
        "metrics": meta["metrics"]["test_world_cup_2026"],
    }
    final = next(
        (m for m in reversed(predictor.engine.matches) if m.tournament == "FIFA World Cup" and m.day.year == 2026),
        None,
    )
    if final:
        p = predictor.predict(final.home, final.away, neutral=final.neutral, as_of=final.day, match_type="world_cup")
        summary["example"] = {
            "title": "2026 FIFA World Cup final",
            "date": final.day.isoformat(),
            "home_team": final.home,
            "away_team": final.away,
            "prediction": {"home": p["home_win"], "draw": p["draw"], "away": p["away_win"]},
            "result": {"home": final.home_goals, "away": final.away_goals},
            "factors": p["factors"],
            "flags": await _flags([final.home, final.away]),
        }
    summary["evaluation"]["dataset_matches"] = len(predictor.engine.matches)
    return summary


async def _flags(names: list[str]) -> dict[str, str]:
    """Flag URLs from the cached national-team directory; empty if unavailable."""
    try:
        directory = await get_football_service().national_teams()
    except ProviderError:
        return {}
    return {n: directory[n.lower()]["crest"] for n in names if n.lower() in directory and directory[n.lower()].get("crest")}


@router.get("/model", status_code=status.HTTP_200_OK)
async def get_model_info(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """The active model, the teams it can predict, and each team's code and flag."""
    predictor = get_predictor()
    teams = predictor.supported_teams()
    try:
        directory = await get_football_service().national_teams()
    except ProviderError:
        directory = {}
    aliases_for = getattr(predictor, "aliases_for", lambda _name: [])
    team_info = {}
    for name in teams:
        entry = next((directory[k] for k in [name.lower(), *aliases_for(name)] if k in directory), None)
        if entry:
            team_info[name] = {"id": entry.get("id"), "tla": entry.get("tla"), "crest": entry.get("crest")}
    return {
        "model": predictor.info.__dict__,
        "teams": teams,
        "team_info": team_info,
        "data_up_to": _data_up_to(predictor),
        "data_from": _data_from(predictor),
    }


@router.post("/compute", response_model=PredictionComputeResponse, status_code=status.HTTP_200_OK)
async def compute_prediction(
    request: PredictionComputeRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> PredictionComputeResponse:
    """Compute outcome probabilities for two teams. Writes nothing to the database."""
    _same_team(request.home_team, request.away_team)
    try:
        result = _predict(request, request.kickoff_utc)
    except UnsupportedTeamError as exc:
        raise _unsupported(exc) from exc

    return PredictionComputeResponse(
        home_team=result["home_team"],
        away_team=result["away_team"],
        win_prob_home=result["home_win"],
        win_prob_away=result["away_win"],
        draw_prob=result["draw"],
        underdog_insight=result["insight"],
        neutral=result["neutral"],
        match_type=result.get("match_type"),
        as_of=result.get("as_of"),
        factors=result.get("factors"),
        model=result["model"],
    )


WHAT_IF_PER_MINUTE = 30
what_if_limiter = RateLimiter(WHAT_IF_PER_MINUTE, 60)


@router.post("/what-if", status_code=status.HTTP_200_OK)
def what_if_prediction(request: WhatIfRequest, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """The real prediction and a hypothetical one with some inputs changed, from the
    same model. Writes nothing to the database: scenarios are never saved."""
    if not what_if_limiter.allow(current_user["id"]):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many scenarios in a minute. Wait a moment and try again.",
        )
    _same_team(request.home_team, request.away_team)
    predictor = get_predictor()
    if not hasattr(predictor, "engine"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="What-if scenarios aren't available right now.",
        )
    from app.ml.what_if import Overrides, WhatIfError, what_if

    try:
        return what_if(
            predictor,
            request.home_team,
            request.away_team,
            request.neutral,
            request.match_type,
            _as_of(request.home_team, request.away_team, request.kickoff_utc),
            Overrides(**request.overrides.model_dump()),
        )
    except UnsupportedTeamError as exc:
        raise _unsupported(exc) from exc
    except WhatIfError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


SAVES_PER_MINUTE = 30
save_limiter = RateLimiter(SAVES_PER_MINUTE, 60)


@router.post("/save", response_model=Prediction, status_code=status.HTTP_201_CREATED)
async def save_prediction(
    request: PredictionSaveRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> Prediction:
    """Recompute with the current model and persist for the authenticated user.

    When `external_match_id` is given, the prediction is linked to that real
    fixture (re-saving it replaces the user's earlier prediction for it, but
    after kick-off one saved before it is kept: 409) and graded automatically
    once it finishes. Its teams must be the fixture's, and the kick-off time is
    the fixture's too, not `kickoff_utc`: after kick-off the model only gets data
    from before the match. Otherwise every save is a new row.
    """
    if not save_limiter.allow(current_user["id"]):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many saves at once. Try again in a minute.")
    _same_team(request.home_team, request.away_team)
    match = None
    if request.external_match_id is not None:
        try:
            match = await get_football_service().match(request.external_match_id)
        except ProviderError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc
    return await run_in_threadpool(_save, request, match, current_user)


def _save(request: PredictionSaveRequest, match: dict[str, Any] | None, current_user: dict[str, Any]) -> Prediction:
    """Compute and store a prediction; `match` is the real fixture it is for, if any."""
    kickoff = datetime.fromisoformat(match["utc_date"].replace("Z", "+00:00")) if match else request.kickoff_utc
    try:
        result = _predict(request, kickoff)
    except UnsupportedTeamError as exc:
        raise _unsupported(exc) from exc
    if match is not None:
        _check_fixture(match, result["home_team"], result["away_team"])

    ext = request.external_match_id
    try:
        existing: list[dict[str, Any]] = []
        if match is not None:
            existing = (
                supabase.table("predictions").select("id, created_at")
                .eq("user_id", current_user["id"]).eq("external_match_id", ext).limit(1).execute()
            ).data or []
            if existing and _saved_before_kick_off(existing[0], match, kickoff):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This match has kicked off, so the prediction you saved before kick-off can't be changed. It's still on your dashboard.",
                )

        home_team = _fetch_or_create_team(result["home_team"])
        away_team = _fetch_or_create_team(result["away_team"])

        payload: dict[str, Any] = {
            "user_id": current_user["id"],
            "win_prob_home": result["home_win"],
            "win_prob_away": result["away_win"],
            "draw_prob": result["draw"],
            "underdog_insight": result["insight"],
            "model_version": result["model"]["version"],
        }
        if ext is None:
            payload["match_id"] = _create_match(home_team.id, away_team.id).id
            prediction_response = supabase.table("predictions").insert(payload).execute()
        else:
            payload["external_match_id"] = ext
            # Saved before one-row-per-fixture existed (shared per-pairing match row): update it in place.
            if existing:
                prediction_response = supabase.table("predictions").update(payload).eq("id", existing[0]["id"]).execute()
            else:
                payload["match_id"] = _create_match(home_team.id, away_team.id, ext).id
                prediction_response = (
                    supabase.table("predictions").upsert(payload, on_conflict="user_id,match_id").execute()
                )

        prediction_data = cast(dict[str, Any], (prediction_response.data or [payload])[0])
        logger.info(f"Prediction saved for user {current_user['id']} on match_id: {prediction_data.get('match_id')}")
        return _validate_prediction(prediction_data)
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Predictions Router Error: {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Something went wrong on the server. Please try again.",
        ) from exc


async def _grade_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any] | None]:
    """Grade rows linked to a real fixture; None for rows without a link."""
    svc = get_football_service()

    async def one(row: dict[str, Any]) -> dict[str, Any] | None:
        ext = row.get("external_match_id")
        if not ext:
            return None
        try:
            match = await svc.match(int(ext))
        except ProviderError:
            return {"status": "unknown"}
        return grade(row["win_prob_home"], row["draw_prob"], row["win_prob_away"], match)

    return await asyncio.gather(*(one(r) for r in rows))


# Competition used for the model check: the most recent tournament on the free data plan.
MODEL_CHECK_COMPETITION = "WC"
COMPETITION_MATCH_TYPES = {"WC": "world_cup", "EC": "tournament"}


@router.get("/model-check", status_code=status.HTTP_200_OK)
async def model_check(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Run the current model over every finished match of the latest World Cup it can
    predict, and grade each prediction against the real result.

    Each match is predicted as of its kick-off date (features use only earlier
    matches) with its real venue; the result itself is never an input.
    """
    predictor = get_predictor()
    try:
        matches = await get_football_service().competition_matches(MODEL_CHECK_COMPETITION)
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc

    finished = [m for m in matches if m["status"] == "finished" and m["home_team"] and m["away_team"]]
    evaluated = []
    for m in finished:
        home, away = m["home_team"]["name"], m["away_team"]["name"]
        if not (predictor.supports(home) and predictor.supports(away)):
            continue
        context = getattr(predictor, "fixture_context", None)
        as_of, neutral, reversed_ = context(home, away, m["utc_date"]) if context else (m["utc_date"], True, False)
        kind = COMPETITION_MATCH_TYPES.get((m.get("competition") or {}).get("code"), "tournament")
        if reversed_:
            # The listed away side was actually at home: predict from its side, map back.
            q = predictor.predict(away, home, neutral=neutral, as_of=as_of, match_type=kind)
            p = {"home_win": q["away_win"], "draw": q["draw"], "away_win": q["home_win"]}
        else:
            p = predictor.predict(home, away, neutral=neutral, as_of=as_of, match_type=kind)
        evaluated.append(
            {
                "match": m,
                "prediction": {"home": p["home_win"], "draw": p["draw"], "away": p["away_win"]},
                "grade": grade(p["home_win"], p["draw"], p["away_win"], m),
            }
        )

    competition = finished[0]["competition"] if finished else None
    return {
        "model": predictor.info.__dict__,
        "competition": competition,
        "coverage": {"evaluated": len(evaluated), "finished": len(finished)},
        "summary": summarize([e["grade"] for e in evaluated]),
        "matches": evaluated,
    }
