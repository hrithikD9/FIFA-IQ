"""Download the latest international results, then retrain with train.py.

    cd ml && venv/bin/python update_data.py && venv/bin/python train.py

Source: https://github.com/martj42/international_results (CC0 public domain).
The backend reads the copy in backend/app/ml/data/results.csv; restart it after
updating so the feature engine sees the new matches.
"""

from __future__ import annotations

import csv
import io
import urllib.request
from pathlib import Path

URL = "https://raw.githubusercontent.com/martj42/international_results/master/results.csv"
TARGET = Path(__file__).resolve().parents[1] / "backend/app/ml/data/results.csv"
EXPECTED = ["date", "home_team", "away_team", "home_score", "away_score", "tournament", "city", "country", "neutral"]


def main() -> None:
    with urllib.request.urlopen(URL, timeout=60) as resp:  # noqa: S310 (fixed https URL)
        text = resp.read().decode("utf-8")
    rows = list(csv.reader(io.StringIO(text)))
    if rows[0] != EXPECTED or len(rows) < 40000:
        raise SystemExit(f"Unexpected data (header {rows[0]}, {len(rows)} rows); not replacing {TARGET}")
    TARGET.write_text(text, encoding="utf-8")
    print(f"Saved {len(rows) - 1:,} matches (latest {rows[-1][0]}) to {TARGET}")


if __name__ == "__main__":
    main()
