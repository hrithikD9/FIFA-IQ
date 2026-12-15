"""Facts about one finished match, for "Ask the match".

Every fact has a stable id (the same data gives the same ids), a short plain
`label` for evidence chips and a `text` sentence the AI may use. Only data we
really have is included: we have no possession, shots or xG, and a fact says so.
"""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timezone
from typing import Any

from starlette.concurrency import run_in_threadpool

from app.database import supabase
from app.services.grading import split_percents
from app.services.providers import ProviderError

logger = logging.getLogger(__name__)

NO_STATS = "This match's data has no possession, shots, xG or other match statistics."

EVENT_WORDS = {
    "goal": "Goal",
    "penalty_goal": "Penalty goal",
    "own_goal": "Own goal",
    "missed_penalty": "Missed penalty",
    "yellow_card": "Yellow card",
    "second_yellow": "Second yellow card",
    "red_card": "Red card",
    "substitution": "Substitution",
}
EVENT_PREFIX = {
    "goal": "goal", "penalty_goal": "goal", "own_goal": "goal", "missed_penalty": "pen",
    "yellow_card": "card", "second_yellow": "card", "red_card": "card", "substitution": "sub",
}  # fmt: skip
DURATION = {"EXTRA_TIME": " after extra time", "PENALTY_SHOOTOUT": " after extra time"}


def _fact(fid: str, label: str, text: str) -> dict[str, str]:
    return {"id": fid, "label": label, "text": text}


def _name(team: dict[str, Any] | None, fallback: str) -> str:
    return (team or {}).get("short_name") or (team or {}).get("name") or fallback


def _score(home: str, h: Any, a: Any, away: str) -> str:
    return f"{home} {h}–{a} {away}"


def match_facts(detail: dict[str, Any], details: dict[str, Any] | None, model: dict[str, Any] | None) -> list[dict[str, str]]:
    """The match's own facts: result, events, lineups, head-to-head and the model's pre-match view."""
    m = detail["match"]
    home, away = _name(m.get("home_team"), "Home"), _name(m.get("away_team"), "Away")
    s = m.get("score") or {}
    facts = [_fact("score", "Final score", f"Final score{DURATION.get(s.get('duration'), '')}: {_score(home, s.get('home'), s.get('away'), away)}.")]
    ht = s.get("half_time") or {}
    if ht.get("home") is not None:
        facts.append(_fact("half-time", "Half-time score", f"Half-time score: {_score(home, ht['home'], ht['away'], away)}."))
    pens = s.get("penalties")
    if pens and pens.get("home") is not None:
        winner = home if pens["home"] > pens["away"] else away
        facts.append(_fact("penalties", "Penalty shootout", f"{winner} won the penalty shootout {max(pens.values())}–{min(pens.values())}."))

    comp = (m.get("competition") or {}).get("name")
    if comp:
        where = f", matchday {m['matchday']}" if m.get("matchday") else ""
        stage = (m.get("stage") or "").replace("_", " ").lower()
        if stage and stage != "regular season":
            where += f", {stage}"
        facts.append(_fact("competition", "Competition", f"Competition: {comp}{where}."))
    if m.get("utc_date"):
        facts.append(_fact("date", "Date", f"Kick-off: {m['utc_date'][:16].replace('T', ' ')} UTC."))
    if m.get("venue"):
        facts.append(_fact("venue", "Venue", f"Venue: {m['venue']}."))
    if m.get("referee"):
        facts.append(_fact("referee", "Referee", f"Referee: {m['referee']}."))

    counters: dict[str, int] = {}
    for e in (details or {}).get("events") or []:
        kind = e.get("type")
        if kind not in EVENT_WORDS:
            continue
        prefix = EVENT_PREFIX[kind]
        counters[prefix] = counters.get(prefix, 0) + 1
        team = home if e.get("side") == "home" else away
        minute, player = e.get("minute"), e.get("player") or "unknown player"
        word = EVENT_WORDS[kind]
        if kind == "substitution":
            label = f"Sub: {e.get('player_in') or '?'} on {minute}'"
            text = f"Substitution for {team} at {minute}': {e.get('player_in') or 'unknown player'} came on for {player}."
        elif kind == "own_goal":
            label = f"Own goal: {player} {minute}'"
            text = f"Own goal by {player} at {minute}', counted for {team}."
        elif prefix == "goal":
            label = f"{word}: {player} {minute}'"
            assist = f", assisted by {e['assist']}" if e.get("assist") else ""
            text = f"{word} for {team} at {minute}': {player}{assist}."
        else:
            label = f"{word}: {player} {minute}'"
            text = f"{word} for {player} ({team}) at {minute}'." if prefix == "card" else f"{player} ({team}) missed a penalty at {minute}'."
        facts.append(_fact(f"{prefix}-{counters[prefix]}", label, text))

    for side, team in (("home", home), ("away", away)):
        lineup = ((details or {}).get("lineups") or {}).get(side)
        if lineup:
            names = ", ".join(p["name"] for row in lineup["starting"] for p in row if p.get("name"))
            shape = f" ({lineup['formation']})" if lineup.get("formation") else ""
            facts.append(_fact(f"lineup-{side}", f"{team} line-up", f"{team} starting XI{shape}: {names}."))

    h2h = (detail.get("head_to_head") or {}).get("summary")
    if h2h and h2h.get("matches"):
        facts.append(_fact(
            "h2h", "Head-to-head",
            f"Previous meetings before this match ({h2h['matches']} listed): {home} won {h2h['home_team_wins']}, "
            f"{away} won {h2h['away_team_wins']}, {h2h['draws']} draws.",
        ))  # fmt: skip

    if model:
        h, d, a = split_percents(model["home"], model["draw"], model["away"])
        facts.append(_fact(
            "model", "Model before kick-off",
            f"FIFA-IQ model before kick-off ({model['name']}): {home} win {h}%, draw {d}%, {away} win {a}%.",
        ))  # fmt: skip
    facts.append(_fact("no-stats", "No match statistics", NO_STATS))
    return facts


def position_facts(match: dict[str, Any], standings: dict[str, Any] | None, today: str) -> list[dict[str, str]]:
    """Each side's place in the competition's table now (not at the time of the match)."""
    out: list[dict[str, str]] = []
    if not standings:
        return out
    comp = (match.get("competition") or {}).get("name") or "the table"
    for side in ("home", "away"):
        team = match.get(f"{side}_team") or {}
        for table in standings.get("tables") or []:
            if table.get("type") not in (None, "TOTAL"):
                continue
            row = next((r for r in table.get("rows") or [] if (r.get("team") or {}).get("id") == team.get("id")), None)
            if row:
                name = _name(team, side.title())
                group = f" ({table['group'].replace('_', ' ').title()})" if table.get("group") else ""
                out.append(_fact(
                    f"position-{side}", f"{name} table position",
                    f"{name} are {row['position']} in {comp}{group} now, with {row['points']} points from {row['played']} games "
                    f"(current table on {today}, not at the time of this match).",
                ))  # fmt: skip
                break
    return out


def facts_hash(facts: list[dict[str, str]]) -> str:
    return hashlib.sha256(json.dumps(facts, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


# -- gathering the data ---------------------------------------------------------------


def _stored_model_pick(match_id: int) -> dict[str, Any] | None:
    try:
        rows = supabase.table("league_model_picks").select("model, win_prob_home, draw_prob, win_prob_away").eq(
            "external_match_id", match_id
        ).limit(1).execute().data or []
    except Exception as exc:  # the league tables may not exist
        logger.info("Ask: stored model pick unavailable (%s)", type(exc).__name__)
        return None
    if not rows:
        return None
    r = rows[0]
    return {"name": r["model"], "home": r["win_prob_home"], "draw": r["draw_prob"], "away": r["win_prob_away"]}


def _international_model(match: dict[str, Any]) -> dict[str, Any] | None:
    """The deep-learning model on data from before the kick-off (international matches only)."""
    from app.services.predictor import get_predictor

    predictor = get_predictor()
    home, away = (match.get("home_team") or {}).get("name"), (match.get("away_team") or {}).get("name")
    context = getattr(predictor, "fixture_context", None)
    if not (context and home and away and predictor.supports(home) and predictor.supports(away)):
        return None
    as_of, neutral, reversed_ = context(home, away, match["utc_date"])
    if reversed_:
        p = predictor.predict(away, home, neutral=neutral, as_of=as_of, match_type="tournament")
        p = {**p, "home_win": p["away_win"], "away_win": p["home_win"]}
    else:
        p = predictor.predict(home, away, neutral=neutral, as_of=as_of, match_type="tournament")
    return {"name": predictor.info.name, "home": p["home_win"], "draw": p["draw"], "away": p["away_win"]}


async def gather(svc: Any, match_id: int) -> tuple[dict[str, Any], list[dict[str, str]]]:
    """(match, its own facts). Raises ProviderError if the match itself can't be loaded."""
    detail = await svc.match_detail(match_id)
    match = detail["match"]
    details = None
    if match.get("status") == "finished":
        try:
            details = await svc.match_details(match_id)
        except ProviderError as exc:
            logger.info("Ask: match details unavailable (%s)", type(exc).__name__)
    model = await run_in_threadpool(_stored_model_pick, match_id)
    if model is None and match.get("is_international"):
        try:
            model = await run_in_threadpool(_international_model, match)
        except Exception as exc:  # unsupported teams, baseline model, ...
            logger.info("Ask: no model view for match %s (%s)", match_id, type(exc).__name__)
    return match, match_facts(detail, details if (details or {}).get("available") else None, model)


async def standings_for(svc: Any, match: dict[str, Any]) -> list[dict[str, str]]:
    code = (match.get("competition") or {}).get("code")
    if not code:
        return []
    try:
        table = await svc.standings(code)
    except ProviderError as exc:
        logger.info("Ask: standings unavailable (%s)", type(exc).__name__)
        return []
    return position_facts(match, table, datetime.now(timezone.utc).date().isoformat())
