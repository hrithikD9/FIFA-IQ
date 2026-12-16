"""A searchable index of club and national-team players.

football-data's competition team lists include every squad, so one cached call
per competition (top five leagues, Champions League, World Cup, European
Championship) covers ~4,000 players with ids, positions, birth dates and
nationalities, at no extra provider cost. A player in both a club and a
national squad appears once, with both teams.

The same index links Highlightly lineups (their own player ids) to football-data
players, so lineup faces share the per-player photo cache and can link to
player pages.
"""

from __future__ import annotations

import re
from typing import Any

from app.services.match_details import _name_match

CLUB_COMPETITIONS = ("PD", "PL", "BL1", "SA", "FL1", "CL")
NATIONAL_COMPETITIONS = ("WC", "EC")
TOP_LEAGUES = ("PD", "PL", "BL1", "SA", "FL1")
SPLIT = re.compile(r"[\s\-.']+")
INITIAL = re.compile(r"^(\w)\.\s")


def _fold(text: str | None) -> str:
    from app.services.football import normalize_name  # avoid a circular import

    return normalize_name(text)


def _tokens(text: str) -> list[str]:
    return [t for t in SPLIT.split(text) if t]


def build_index(payloads: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Players from competition team lists ({code: payload}), clubs before national teams."""
    players: dict[int, dict[str, Any]] = {}
    for code in (*CLUB_COMPETITIONS, *NATIONAL_COMPETITIONS):
        add_competition(players, code, payloads.get(code))
    return list(players.values())


def add_competition(players: dict[int, dict[str, Any]], code: str, payload: dict[str, Any] | None) -> None:
    """Add one competition's team list to `players` (id -> entry). Called in the order of
    build_index, one payload at a time, so the payloads need not all be held at once."""
    from app.services.football import _team_ref, normalize_player_ref

    if not payload:
        return
    side = "national_team" if code in NATIONAL_COMPETITIONS else "club"
    for team in payload.get("teams") or []:
        ref = _team_ref(team)
        for p in team.get("squad") or []:
            if p.get("id") is None or not p.get("name"):
                continue
            entry = players.get(p["id"])
            if entry is None:
                key = _fold(p["name"])
                entry = {**normalize_player_ref(p), "club": None, "national_team": None, "_key": key, "_tokens": _tokens(key), "_top": False}
                players[p["id"]] = entry
            if entry[side] is None:  # the first competition wins (leagues before the Champions League)
                entry[side] = ref
            if code in TOP_LEAGUES:
                entry["_top"] = True


def public(p: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in p.items() if not k.startswith("_")}


def search_index(index: list[dict[str, Any]], query: str, limit: int = 8) -> list[dict[str, Any]]:
    """Best matches for a name, accent- and case-insensitive.

    Exact name; every query word a whole name word ("messi" is Lionel Messi, not
    Junior Messias); name starting with the query; every query word starting a
    name word ("vini jun"); then substrings. Ties: the query matching the last
    name, internationals, players in the top five leagues, shorter names.
    """
    q = _fold(query)
    words = _tokens(q)
    if not words:
        return []
    ranked = []
    for p in index:
        key, tokens = p["_key"], p["_tokens"]
        if key == q:
            rank = 0
        elif all(w in tokens for w in words):
            rank = 1
        elif key.startswith(q):
            rank = 2
        elif all(any(t.startswith(w) for t in tokens) for w in words):
            rank = 3
        elif q in key:
            rank = 4
        else:
            continue
        surname = tokens[-1] == words[-1] or (len(tokens) > 1 and tokens[-1].startswith(words[-1]))
        ranked.append((rank, not surname, p["national_team"] is None, not p["_top"], len(key), key, p))
    ranked.sort(key=lambda r: r[:6])
    return [public(r[-1]) for r in ranked[:limit]]


def by_team(index: list[dict[str, Any]]) -> dict[int, list[dict[str, Any]]]:
    teams: dict[int, list[dict[str, Any]]] = {}
    for p in index:
        for side in ("club", "national_team"):
            if p[side]:
                teams.setdefault(p[side]["id"], []).append(p)
    return teams


def find_in_squad(name: str | None, squad: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The squad player a lineup name refers to, if exactly one fits (an exact name always wins)."""
    if not name:
        return None
    key = _fold(name)
    exact = [p for p in squad if p["_key"] == key]
    if len(exact) == 1:
        return exact[0]
    close = [p for p in squad if _name_match(name, p["name"])]
    initial = INITIAL.match(key)
    if len(close) > 1 and initial:  # "J. David": Jonathan David, not Dávid Hancko
        close = [p for p in close if p["_tokens"][0].startswith(initial.group(1))]
    if len(close) > 1:  # "Dani Martínez": Daniel Martínez (a whole word in common), not Carlos Martin
        words = set(_tokens(key))
        shared = [len(words & set(p["_tokens"])) for p in close]
        best = max(shared)
        close = [p for p, n in zip(close, shared, strict=True) if n == best]
    return close[0] if len(close) == 1 else None


def link_lineups(lineups: dict[str, Any] | None, squads: dict[str, list[dict[str, Any]]]) -> None:
    """Adds `player_id`, `nationality` and `date_of_birth` from football-data to lineup players, in place.

    `squads` maps "home"/"away" to that team's index players.
    """
    if not lineups:
        return
    for side in ("home", "away"):
        team = lineups.get(side)
        squad = squads.get(side) or []
        if not team or not squad:
            continue
        for p in [*(x for row in team.get("starting") or [] for x in row), *(team.get("substitutes") or [])]:
            found = find_in_squad(p.get("name"), squad)
            if found:
                p["player_id"] = found["id"]
                p["nationality"] = found.get("nationality")
                p["date_of_birth"] = found.get("date_of_birth")
