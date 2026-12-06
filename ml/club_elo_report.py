"""Evaluate the club Elo model (used by the prediction league) on a held-back season.

    cd ml && FOOTBALL_DATA_API_KEY=... ../backend/venv/bin/python club_elo_report.py

Fits on the 2023/24 and 2024/25 seasons of the top five leagues and the Champions
League, then predicts every 2025/26 match before updating the ratings with it.
Writes ml/reports/club_elo.{md,json}. About 18 football-data.org requests, paced
for the free tier (10 a minute). Numpy only, like the backend.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.ml.club_elo import evaluate  # noqa: E402
from app.ml.evaluation import BOOTSTRAP_SAMPLES  # noqa: E402
from app.services.football import normalize_match  # noqa: E402
from app.services.league import CLUB_COMPETITIONS, club_matches  # noqa: E402

SEASONS = (2023, 2024, 2025)
TEST_FROM = date(2025, 7, 1)
REPORTS = ROOT / "ml/reports"


def fetch(code: str, season: int) -> list[dict]:
    req = urllib.request.Request(
        f"https://api.football-data.org/v4/competitions/{code}/matches?season={season}&status=FINISHED",
        headers={"X-Auth-Token": os.environ["FOOTBALL_DATA_API_KEY"]},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310 (fixed https URL)
        return json.load(resp)["matches"]


def main() -> None:
    raw = []
    for code in CLUB_COMPETITIONS:
        for season in SEASONS:
            raw += fetch(code, season)
            print(f"{code} {season}: {len(raw)} matches so far", flush=True)
            time.sleep(7)
    matches = club_matches(normalize_match(m) for m in raw)
    report = evaluate(matches, TEST_FROM)
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "club_elo.json").write_text(json.dumps({"matches": len(matches), "test_from": TEST_FROM.isoformat(), "results": report}, indent=2))
    lines = [
        "# Club Elo model: held-back season",
        "",
        f"- Fitted on {', '.join(CLUB_COMPETITIONS)} seasons 2023/24 and 2024/25; tested on every 2025/26 match "
        "(predicted before the ratings learn its result).",
        f"- {len(matches):,} finished matches in all. Brier is the 3-outcome Brier score (lower is better).",
        f"- 95% bootstrap intervals: {BOOTSTRAP_SAMPLES:,} resamples of the test matches, the same for each model.",
        "",
        "| Model | n | Accuracy | 95% interval | Log loss | Brier | 95% interval |",
        "|---|---|---|---|---|---|---|",
    ]
    for name, m in report.items():
        (a_lo, a_hi), (b_lo, b_hi) = m["ci95"]["accuracy"], m["ci95"]["brier"]
        lines.append(
            f"| {name.replace('_', ' ')} | {m['n']} | {m['accuracy']:.1%} | {a_lo:.1%} to {a_hi:.1%} | "
            f"{m['log_loss']:.3f} | {m['brier']:.3f} | {b_lo:.3f} to {b_hi:.3f} |"
        )
    (REPORTS / "club_elo.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
