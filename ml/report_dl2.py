"""Write ml/reports/evaluation_dl2.md from the test results that the training notebook saved with the weights.

    cd ml && venv/bin/python report_dl2.py

Every number comes from match_model.json, except two that are worked out here: the matches of the bigger test (counted in results.csv),
and the 95% intervals at the 2026 World Cup (from the predictions the site serves). Needs NumPy only; nothing is trained.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.ml.dl_predictor import WidePredictor  # noqa: E402
from app.ml.evaluation import BOOTSTRAP_SAMPLES, bootstrap_ci  # noqa: E402

REPORT = ROOT / "ml/reports/evaluation_dl2.md"
BIGGER_TEST_FROM = "2018-06-01"
NAMES = {"dl-2.0": "dl-2.0", "Elo only": "Elo alone", "today's size, 20 inputs": "network with 20 inputs"}


def table(scores: dict, n: int | None = None) -> str:
    """One line per model. `n` adds how many matches were right: only where the rounding of the JSON allows it."""
    lines = [f"| Model |{' Right |' if n else ''} Accuracy | Log loss | Brier |", f"|---|{'---|' if n else ''}---|---|---|"]
    for name, s in scores.items():
        right = f" {round(s['accuracy'] * n)} of {n} |" if n else ""
        lines.append(f"| {NAMES.get(name, name)} |{right} {s['accuracy']:.1%} | {s['log loss']:.3f} | {s['brier']:.3f} |")
    return "\n".join(lines)


def main() -> None:
    model = WidePredictor()
    meta, cutoff = model.meta, model.meta["training_cutoff"]
    cup = [m for m in model.engine.matches if m.tournament == "FIFA World Cup" and m.day.isoformat() >= cutoff]
    probs = np.array([model.probabilities(m.home, m.away, m.neutral, "world_cup", m.day) for m in cup])
    outcomes = np.array([m.outcome for m in cup])
    after, bigger = dict(meta["test_after_cutoff"]), meta["test"]
    world_cup, since = dict(after["World Cup 2026"]), dict(after["all matches since"])
    n, n_since = world_cup.pop("n"), since.pop("n")
    if (len(cup), round(float((probs.argmax(1) == outcomes).mean()), 4)) != (n, world_cup["dl-2.0"]["accuracy"]):
        raise SystemExit("The served model doesn't give the World Cup result of match_model.json; report not written.")
    ci = bootstrap_ci(probs, outcomes)
    n_bigger = sum(BIGGER_TEST_FROM <= m.day.isoformat() <= meta["data_last_match"] for m in model.engine.matches)
    REPORT.write_text(f"""# FIFA-IQ model evaluation: {meta['version']}

- Model: the average of {meta['networks']} networks, {meta['architecture']}
- Trained on {meta['trained_on']['matches']:,} internationals from {meta['trained_on']['from']} up to {cutoff}, and on none after that
- Notebook: `ml/notebooks/match_model_dl2.ipynb`. Data: {', '.join(meta['data'])}
- Inputs of a match use only matches before its day. Brier is the 3-outcome Brier score (0 perfect, 0.667 for guessing). Lower log loss and Brier are better.

## The served weights: matches they never saw

### 2026 World Cup, {n} matches

{table(world_cup, n)}

The difference is a few matches, so this test alone doesn't show that one model is better. 95% bootstrap intervals of {meta['version']}
({BOOTSTRAP_SAMPLES:,} resamples of the {n} matches): accuracy {ci['accuracy'][0]:.1%} to {ci['accuracy'][1]:.1%}, Brier {ci['brier'][0]:.3f} to {ci['brier'][1]:.3f}.

### All {n_since} internationals since {cutoff}, with that World Cup

{table(since)}

## The kind of network: a bigger test

{n_bigger:,} internationals since June 2018. **This isn't a test of the served weights:** for each period the networks were trained again, only on
earlier matches. It shows how good this kind of network is, compared with others on the same matches. Its percentages can't be compared with those
of the 2026 World Cup above or of `evaluation.md` (dl-1.0): those are other matches.

{table(bigger['all since 2018-06'])}

Only the World Cups of 2018, 2022 and 2026 in it:

{table(bigger['World Cups 2018, 2022, 2026'])}
""", encoding="utf-8")
    print(f"Wrote {REPORT}")


if __name__ == "__main__":
    main()
