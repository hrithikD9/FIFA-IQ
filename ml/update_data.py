"""Download the latest international results, goalscorers and shootouts.

    cd ml && venv/bin/python update_data.py

Source: https://github.com/martj42/international_results (CC0 public domain).
The backend reads the copies in backend/app/ml/data/; restart it after updating so
the model sees the new matches. Its weights stay the same: dl-2.0 is trained in
notebooks/match_model_dl2.ipynb, dl-1.0 (from the results only) by train.py.
"""

from __future__ import annotations

import csv
import io
import urllib.request
from pathlib import Path

URL = "https://raw.githubusercontent.com/martj42/international_results/master/"
FOLDER = Path(__file__).resolve().parents[1] / "backend/app/ml/data"
EXPECTED = {  # name -> header, least number of rows
    "results.csv": (["date", "home_team", "away_team", "home_score", "away_score", "tournament", "city", "country", "neutral"], 40000),
    "goalscorers.csv": (["date", "home_team", "away_team", "team", "scorer", "minute", "own_goal", "penalty", "assist"], 40000),
    "shootouts.csv": (["date", "home_team", "away_team", "winner", "first_shooter"], 600),
}


def main() -> None:
    texts = {}
    for name, (header, least) in EXPECTED.items():  # all are checked before one is replaced
        with urllib.request.urlopen(URL + name, timeout=60) as resp:  # noqa: S310 (fixed https URL)
            texts[name] = resp.read().decode("utf-8")
        rows = list(csv.reader(io.StringIO(texts[name])))
        if rows[0] != header or len(rows) < least:
            raise SystemExit(f"Unexpected {name} (header {rows[0]}, {len(rows)} rows); nothing replaced in {FOLDER}")
        print(f"{name}: {len(rows) - 1:,} rows, latest {rows[-1][0]}")
    for name, text in texts.items():
        (FOLDER / name).write_text(text, encoding="utf-8")
    print(f"Saved in {FOLDER}")


if __name__ == "__main__":
    main()
