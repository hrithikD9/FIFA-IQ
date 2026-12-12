"""Uncertainty of test-set scores (NumPy only, used by ml/train.py)."""

from __future__ import annotations

import numpy as np

BOOTSTRAP_SAMPLES = 10_000
BOOTSTRAP_SEED = 42


def bootstrap_ci(probs: np.ndarray, y: np.ndarray, samples: int = BOOTSTRAP_SAMPLES) -> dict[str, list[float]]:
    """95% bootstrap intervals for accuracy and 3-outcome Brier score.

    Matches are resampled with replacement. The fixed seed draws the same resamples
    for every model scored on the same matches, so their intervals are comparable.
    """
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    idx = rng.integers(0, len(y), size=(samples, len(y)))
    hits = (probs.argmax(1) == y).astype(float)
    brier = ((probs - np.eye(probs.shape[1])[y]) ** 2).sum(1)

    def interval(per_match: np.ndarray) -> list[float]:
        low, high = np.percentile(per_match[idx].mean(1), [2.5, 97.5])
        return [round(float(low), 4), round(float(high), 4)]

    return {"accuracy": interval(hits), "brier": interval(brier)}
