"""'On this day': memorable international matches played on today's date in past years.

Fully local: built once from backend/app/ml/data/results.csv (the model's own
training data). Every match gets each team's Elo rating *before* kick-off
(same method as the model's features), which lets us rank matches by how
notable they were: finals, World Cup games, upsets, big scores, strong teams,
and round anniversaries.
"""

from __future__ import annotations

import csv
import sys
from collections import defaultdict
from datetime import date
from functools import lru_cache
from typing import Any

from app.ml.dl_predictor import DATA
from app.ml.features import ELO_START, HOME_ELO, goal_multiplier, k_factor, match_type

SHOWN = 5
SOURCE = "International football results 1872-present (martj42/international_results)"
FIRST_INTERNATIONAL = date(1872, 11, 30)

# How much each kind of match matters on its own.
KIND_WEIGHT = {"world_cup": 5.0, "tournament": 3.0, "qualifier": 1.5, "friendly": 0.5}
FINAL_BONUS = {"world_cup": 6.0, "tournament": 2.5}
# The two oldest and best-known continental tournaments count a little more.
PRESTIGE = {"UEFA Euro", "Copa América"}
PRESTIGE_BONUS = 1.0
UPSET_EXPECTED = 0.3  # a winner given under 30% by Elo is an upset
GOAL_FEST = 7
THRASHING = 6


def _expected_home(elo_home: float, elo_away: float, neutral: bool) -> float:
    dr = elo_home + (0 if neutral else HOME_ELO) - elo_away
    return 1 / (10 ** (-dr / 400) + 1)


@lru_cache(maxsize=1)
def _matches_by_day() -> dict[str, list[dict[str, Any]]]:
    """Every played match, with pre-match Elo, grouped by 'MM-DD'."""
    with open(DATA, newline="", encoding="utf-8") as fh:
        rows = [r for r in csv.DictReader(fh) if r["home_score"] not in ("", "NA") and r["away_score"] not in ("", "NA")]
    rows.sort(key=lambda r: r["date"])

    # The last match day of each tournament edition is its final (tournaments only).
    last_day: dict[tuple[str, str], str] = {}
    per_day: dict[tuple[str, str, str], int] = defaultdict(int)
    for r in rows:
        if match_type(r["tournament"]) in FINAL_BONUS:
            key = (r["tournament"], r["date"][:4])
            last_day[key] = max(last_day.get(key, ""), r["date"])
            per_day[(*key, r["date"])] += 1

    elo: dict[str, float] = defaultdict(lambda: ELO_START)
    by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        home, away = r["home_team"], r["away_team"]
        hg, ag = int(r["home_score"]), int(r["away_score"])
        neutral = r["neutral"].upper() == "TRUE"
        kind = match_type(r["tournament"])
        eh, ea = elo[home], elo[away]
        expected = _expected_home(eh, ea, neutral)
        actual = 1.0 if hg > ag else 0.5 if hg == ag else 0.0
        elo[home], elo[away] = (
            eh + k_factor(kind) * goal_multiplier(hg - ag) * (actual - expected),
            ea - k_factor(kind) * goal_multiplier(hg - ag) * (actual - expected),
        )
        key = (r["tournament"], r["date"][:4])
        is_final = (
            kind in FINAL_BONUS
            and last_day.get(key) == r["date"]
            and per_day[(*key, r["date"])] == 1  # one match that day: really the final
        )
        # Interned: teams, tournaments, cities and countries repeat across ~50k matches.
        by_day[r["date"][5:]].append(
            {
                "date": sys.intern(r["date"]),
                "home": sys.intern(home),
                "away": sys.intern(away),
                "home_goals": hg,
                "away_goals": ag,
                "tournament": sys.intern(r["tournament"]),
                "city": sys.intern(r["city"]),
                "country": sys.intern(r["country"]),
                "neutral": neutral,
                "kind": kind,
                "final": is_final,
                "elo_home": round(eh),
                "elo_away": round(ea),
                "expected_home": expected,
            }
        )
    return by_day


def _winner_chance(m: dict[str, Any]) -> float | None:
    """The winner's pre-match expected score (None for a draw)."""
    if m["home_goals"] == m["away_goals"]:
        return None
    return m["expected_home"] if m["home_goals"] > m["away_goals"] else 1 - m["expected_home"]


def score(m: dict[str, Any], year: int) -> tuple[float, list[str]]:
    """How notable a match is, and the tags that explain it."""
    tags: list[str] = []
    day = date.fromisoformat(m["date"])
    value = KIND_WEIGHT[m["kind"]]
    if m["tournament"] in PRESTIGE:
        value += PRESTIGE_BONUS * (2 if m["final"] else 1)
    if day == FIRST_INTERNATIONAL:
        value += 20
        tags.append("First international")
    if m["final"]:
        value += FINAL_BONUS[m["kind"]]
        tags.append("World Cup final" if m["kind"] == "world_cup" else "Final")
    # Strong teams make a match more memorable, and an upset among them more surprising.
    strength = (m["elo_home"] + m["elo_away"]) / 2
    value += max(0.0, min(3.0, (strength - 1650) / 120))
    chance = _winner_chance(m)
    if chance is not None and chance < UPSET_EXPECTED and m["kind"] != "friendly":
        value += (0.5 - chance) * 10 * max(0.3, min(1.0, (strength - 1400) / 400))
        tags.append("Upset")
    goals = m["home_goals"] + m["away_goals"]
    margin = abs(m["home_goals"] - m["away_goals"])
    if goals >= GOAL_FEST:
        value += min(goals - GOAL_FEST + 1, 4) * 0.5
    if margin >= THRASHING:
        tags.append("Thrashing")
    elif goals >= GOAL_FEST:
        tags.append("Goal fest")
    years_ago = year - day.year
    if years_ago > 0 and years_ago % 25 == 0:
        value += 2.0
        tags.append(f"{years_ago}th anniversary")
    return value, tags


def describe(m: dict[str, Any]) -> str:
    """One plain sentence, e.g. 'Uruguay beat Brazil 2–1 in the FIFA World Cup in Rio de Janeiro.'"""
    hg, ag = m["home_goals"], m["away_goals"]
    if hg == ag:
        result = f"{m['home']} and {m['away']} drew {hg}–{ag}"
    else:
        win, lose = (m["home"], m["away"]) if hg > ag else (m["away"], m["home"])
        result = f"{win} beat {lose} {max(hg, ag)}–{min(hg, ag)}"
    year = m["date"][:4]
    if m["final"]:
        where = f" in the {year} {m['tournament']} final"
    elif m["kind"] == "friendly" and m["tournament"] == "Friendly":
        where = " in a friendly"
    elif m["kind"] == "qualifier":
        where = f" in {m['tournament']}"
    else:
        where = f" at the {year} {m['tournament']}"
    return f"{result}{where}, in {m['city']}."


def on_this_day(month: int, day: int, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    key = f"{month:02d}-{day:02d}"
    year = today.year
    matches = [m for m in _matches_by_day().get(key, []) if m["date"] < today.isoformat()]

    ranked = sorted(((score(m, year), m) for m in matches), key=lambda x: (-x[0][0], x[1]["date"]))
    picked: list[dict[str, Any]] = []
    editions: set[tuple[str, str]] = set()
    for (value, tags), m in ranked:
        edition = (m["tournament"], m["date"][:4])
        if edition in editions and m["kind"] != "friendly":
            continue  # one match per tournament edition keeps the list varied
        editions.add(edition)
        chance = _winner_chance(m)
        picked.append(
            {
                "date": m["date"],
                "year": int(m["date"][:4]),
                "years_ago": year - int(m["date"][:4]),
                "home": m["home"],
                "away": m["away"],
                "home_goals": m["home_goals"],
                "away_goals": m["away_goals"],
                "tournament": m["tournament"],
                "city": m["city"],
                "country": m["country"],
                "final": m["final"],
                "tags": tags,
                "winner_chance": round(chance, 2) if chance is not None else None,
                "summary": describe(m),
                "score": round(value, 2),
            }
        )
        if len(picked) == SHOWN:
            break

    return {
        "date": key,
        "total": len(matches),
        "first_year": min((int(m["date"][:4]) for m in matches), default=None),
        "matches": picked,
        "source": SOURCE,
    }
