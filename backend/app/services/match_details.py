"""Scorecard details (events and lineups) from Highlightly for football-data.org matches.

football-data.org's free plan has no goal scorers, cards, substitutions or
lineups, so they come from Highlightly. Its matches have their own ids, so a
football-data match is found in Highlightly's list for the same day and
competition by kick-off time and team names. Pure functions only; the I/O is in
FootballService.match_details.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any

from app.services.football import normalize_name

# football-data.org competition code -> Highlightly league name.
HL_LEAGUES = {
    "PD": "La Liga",
    "PL": "Premier League",
    "BL1": "Bundesliga",
    "SA": "Serie A",
    "FL1": "Ligue 1",
    "CL": "UEFA Champions League",
    "WC": "World Cup",
}

_AFFIXES = {"fc", "cf", "afc", "sc", "ac", "ssc", "as", "rc", "rcd", "ca", "cd", "ud", "sv", "vfb", "vfl", "tsg", "bv", "ogc", "losc", "club", "de", "kv"}
KICKOFF_TOLERANCE = timedelta(hours=3)

EVENT_TYPES = {
    "goal": "goal",
    "own goal": "own_goal",
    "penalty": "penalty_goal",
    "missed penalty": "missed_penalty",
    "yellow card": "yellow_card",
    "red card": "red_card",
    "second yellow card": "second_yellow",
    "yellow-red card": "second_yellow",
    "substitution": "substitution",
}


def _parse(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _tokens(*names: str | None) -> set[str]:
    out: set[str] = set()
    for name in names:
        for t in re.split(r"[\s\-./']+", normalize_name(name)):
            if len(t) > 1 and t not in _AFFIXES:
                out.add(t)
    return out


def _team_score(team: dict[str, Any] | None, hl_name: str | None) -> int:
    """2 for the same name, 1 for a shared name word, else 0."""
    team = team or {}
    if normalize_name(hl_name) in {normalize_name(team.get("name")), normalize_name(team.get("short_name"))}:
        return 2
    return 1 if _tokens(team.get("name"), team.get("short_name")) & _tokens(hl_name) else 0


def find_highlightly_match(match: dict[str, Any], candidates: list[dict[str, Any]]) -> tuple[dict[str, Any], bool] | None:
    """The Highlightly match for a normalized football-data match.

    Returns (hl_match, swapped); `swapped` is True when Highlightly lists the
    teams the other way round (possible at neutral venues).
    """
    kickoff = _parse(match.get("utc_date"))
    home, away = match.get("home_team"), match.get("away_team")
    best, best_score, best_swapped = None, 0, False
    for c in candidates:
        ck = _parse(c.get("date"))
        if kickoff and ck and abs(ck - kickoff) > KICKOFF_TOLERANCE:
            continue
        hl_home, hl_away = (c.get("homeTeam") or {}).get("name"), (c.get("awayTeam") or {}).get("name")
        for flipped, (a, b) in ((False, (hl_home, hl_away)), (True, (hl_away, hl_home))):
            sa, sb = _team_score(home, a), _team_score(away, b)
            # Both teams must match, at least by a shared name word.
            if sa and sb and sa + sb > best_score:
                best, best_score, best_swapped = c, sa + sb, flipped
    return (best, best_swapped) if best else None


def _minute(value: Any) -> tuple[str, float]:
    """("90+3", 90.03) from "90+3"; unknown minutes sort last."""
    text = str(value or "").strip().rstrip("'")
    m = re.fullmatch(r"(\d+)(?:\s*\+\s*(\d+))?", text)
    if not m:
        return text, 999.0
    base, extra = int(m.group(1)), int(m.group(2) or 0)
    return (f"{base}+{extra}" if extra else str(base)), base + extra / 100


def normalize_events(events: list[dict[str, Any]], hl_home_id: Any, swapped: bool) -> list[dict[str, Any]]:
    """Goals, cards, substitutions and VAR decisions in time order.

    Own goals are listed under the team that benefited (as Highlightly does).
    For substitutions, `player` went off and `player_in` came on.
    """
    out = []
    for e in events or []:
        raw = (e.get("type") or "").strip()
        kind = EVENT_TYPES.get(raw.lower()) or ("var" if raw.lower().startswith("var") else "other")
        is_home = (e.get("team") or {}).get("id") == hl_home_id
        side = "home" if is_home != swapped else "away"
        minute, order = _minute(e.get("time"))
        out.append(
            {
                "minute": minute,
                "order": order,
                "type": kind,
                "label": raw,
                "side": side,
                "player": fix_text(e.get("player")),
                "player_id": e.get("playerId"),
                "assist": fix_text(e.get("assist")) if kind in ("goal", "penalty_goal") else None,
                "player_in": fix_text(e.get("substituted")) if kind == "substitution" else None,
            }
        )
    out.sort(key=lambda e: e["order"])  # stable: keeps the provider's order within a minute
    return out


_MOJIBAKE = ("Ã", "Â", "â€", "Å", "Ä")


def fix_text(text: str | None) -> str | None:
    """Repairs UTF-8 text that was decoded as Latin-1 / Windows-1252 ("MartÃ\xadnez" -> "Martínez")."""
    if not text or not any(m in text for m in _MOJIBAKE):
        return text
    for codec in ("latin-1", "cp1252"):
        try:
            return text.encode(codec).decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            continue
    return text


def _player(p: dict[str, Any]) -> dict[str, Any]:
    return {"id": p.get("id"), "name": fix_text(p.get("name")), "number": p.get("number"), "position": p.get("position")}


def _team_lineup(t: dict[str, Any] | None) -> dict[str, Any] | None:
    if not t:
        return None
    rows = [[_player(p) for p in row] for row in t.get("initialLineup") or []]
    if not any(rows):
        return None
    return {
        "formation": t.get("formation"),
        "starting": rows,  # rows from goalkeeper forward, as in the formation
        "substitutes": [_player(p) for p in t.get("substitutes") or []],
    }


def normalize_lineups(payload: dict[str, Any] | None, swapped: bool) -> dict[str, Any] | None:
    if not payload:
        return None
    home, away = _team_lineup(payload.get("homeTeam")), _team_lineup(payload.get("awayTeam"))
    if swapped:
        home, away = away, home
    return {"home": home, "away": away} if (home or away) else None


_ABBREVIATED = re.compile(r"^\w\.\s")


def _name_match(a: str | None, b: str | None) -> bool:
    """Same player under two spellings: "Dani Olmo" / "Daniel Olmo Carvajal", "Gavi" / "Pablo Páez Gavira".

    A shared first name alone ("Pau Cubarsí" / "Pau Víctor") is not a match.
    """
    if not a or not b:
        return False
    if normalize_name(a) == normalize_name(b):
        return True
    la = [t for t in re.split(r"[\s\-./']+", normalize_name(a)) if len(t) > 1]
    lb = [t for t in re.split(r"[\s\-./']+", normalize_name(b)) if len(t) > 1]
    for i, x in enumerate(la):
        for j, y in enumerate(lb):
            same = x == y or (len(x) >= 4 and len(y) >= 4 and (x.startswith(y) or y.startswith(x)))
            if same and not (i == 0 and j == 0 and len(la) > 1 and len(lb) > 1):
                return True
    return False


def link_events_to_lineups(events: list[dict[str, Any]], lineups: dict[str, Any] | None) -> None:
    """Uses lineup ids and names in events, in place.

    Event player ids match lineup ids; a substitute coming on is named only, so
    they are found by name among that team's substitutes. Lineup names are
    preferred ("Raphinha" over "Raphael Dias Belloli") unless abbreviated.
    """
    if not lineups:
        return
    by_id: dict[Any, dict[str, Any]] = {}
    for side in ("home", "away"):
        team = lineups.get(side) or {}
        for p in [p for row in team.get("starting") or [] for p in row] + list(team.get("substitutes") or []):
            if p.get("id") is not None:
                by_id[p["id"]] = p
    for e in events:
        e["player_in_id"] = None
        p = by_id.get(e.get("player_id"))
        if p and p.get("name") and not _ABBREVIATED.match(p["name"]):
            e["player"] = p["name"]
        if e["type"] == "substitution" and e.get("player_in"):
            subs = (lineups.get(e["side"]) or {}).get("substitutes") or []
            hit = next((s for s in subs if normalize_name(s.get("name")) == normalize_name(e["player_in"])), None)
            hit = hit or next((s for s in subs if _name_match(s.get("name"), e["player_in"])), None)
            if hit:
                e["player_in_id"] = hit.get("id")
                if hit.get("name") and not _ABBREVIATED.match(hit["name"]):
                    e["player_in"] = hit["name"]
