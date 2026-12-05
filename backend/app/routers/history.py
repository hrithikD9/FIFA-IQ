"""World Cup history computed from the international results dataset.

Public (the Football history page is open to visitors) and fully local: no
external API calls. Numbers are computed from backend/app/ml/data/results.csv;
champions come from a small verified table, because three finals were decided on
penalties (not in the scores) and 1950 had no final.
"""

from __future__ import annotations

import csv
import re
from collections import Counter, defaultdict
from datetime import date
from functools import lru_cache
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.ml.dl_predictor import DATA
from app.services.football import FootballService, get_football_service
from app.services.history_showcase import history_showcase
from app.services.on_this_day import on_this_day

router = APIRouter()

CHAMPIONS = {
    1930: "Uruguay", 1934: "Italy", 1938: "Italy", 1950: "Uruguay", 1954: "West Germany",
    1958: "Brazil", 1962: "Brazil", 1966: "England", 1970: "Brazil", 1974: "West Germany",
    1978: "Argentina", 1982: "Italy", 1986: "Argentina", 1990: "West Germany", 1994: "Brazil",
    1998: "France", 2002: "Brazil", 2006: "Italy", 2010: "Spain", 2014: "Germany",
    2018: "France", 2022: "Argentina", 2026: "Spain",
}  # fmt: skip
FINALS_ON_PENALTIES = {1994, 2006, 2022}
NO_FINAL = {1950}  # decided by a final group stage
HOST_SHARE = 0.1  # a country hosting at least 10% of matches counts as a host


@lru_cache(maxsize=1)
def world_cup_summary() -> dict[str, Any]:
    by_year: dict[int, list[dict[str, str]]] = defaultdict(list)
    with open(DATA, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row["tournament"] == "FIFA World Cup" and row["home_score"] not in ("", "NA"):
                by_year[int(row["date"][:4])].append(row)

    tournaments = []
    for year in sorted(by_year):
        rows = sorted(by_year[year], key=lambda r: r["date"])
        goals = sum(int(r["home_score"]) + int(r["away_score"]) for r in rows)
        countries = Counter(r["country"] for r in rows)
        hosts = [c for c, n in countries.most_common() if n >= HOST_SHARE * len(rows)]
        final = None
        if year not in NO_FINAL:
            last = rows[-1]
            final = {
                "date": last["date"],
                "home": last["home_team"],
                "away": last["away_team"],
                "home_goals": int(last["home_score"]),
                "away_goals": int(last["away_score"]),
                "on_penalties": year in FINALS_ON_PENALTIES,
            }
        tournaments.append(
            {
                "year": year,
                "hosts": hosts,
                "champion": CHAMPIONS.get(year),
                "matches": len(rows),
                "goals": goals,
                "goals_per_match": round(goals / len(rows), 2),
                "final": final,
            }
        )

    all_matches = sum(t["matches"] for t in tournaments)
    all_goals = sum(t["goals"] for t in tournaments)
    titles = Counter(t["champion"] for t in tournaments if t["champion"])
    return {
        "tournaments": tournaments,
        "totals": {
            "tournaments": len(tournaments),
            "matches": all_matches,
            "goals": all_goals,
            "goals_per_match": round(all_goals / all_matches, 2) if all_matches else None,
            "most_titles": [{"team": t, "titles": n} for t, n in titles.most_common(5)],
        },
        "source": "International football results 1872-present (martj42/international_results)",
    }


@router.get("/world-cups", status_code=status.HTTP_200_OK)
async def world_cups() -> dict[str, Any]:
    """Every men's World Cup: hosts, champion, final, matches and goals per match."""
    try:
        return world_cup_summary()
    except OSError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Historical data is unavailable.") from exc


@router.get("/showcase", status_code=status.HTTP_200_OK)
async def showcase(svc: FootballService = Depends(get_football_service)) -> dict[str, Any]:
    """Milestones, iconic match balls, stadiums and further reading, with Wikipedia pictures."""
    return await history_showcase(svc.cache)


MONTH_DAY = re.compile(r"^(\d{2})-(\d{2})$")


@router.get("/on-this-day", status_code=status.HTTP_200_OK)
async def on_this_day_matches(
    day: str | None = Query(None, alias="date", description="MM-DD in the visitor's time zone; today (UTC) by default."),
) -> dict[str, Any]:
    """Memorable international matches played on this date in past years."""
    if day is None:
        today = date.today()
        month, dom = today.month, today.day
    else:
        found = MONTH_DAY.match(day)
        month, dom = (int(found[1]), int(found[2])) if found else (0, 0)
        try:
            date(2024, month, dom)  # a leap year, so 02-29 is valid
        except ValueError:
            raise HTTPException(422, "date must be MM-DD.") from None
    try:
        return on_this_day(month, dom)
    except OSError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Historical data is unavailable.") from exc
