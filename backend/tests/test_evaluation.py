"""Bootstrap confidence intervals reported by ml/train.py."""

import numpy as np

from app.ml.evaluation import bootstrap_ci

Y = np.array([0, 1, 2, 0] * 25)


def onehot(labels):
    return np.eye(3)[labels]


def test_a_perfect_model_has_a_zero_width_interval():
    ci = bootstrap_ci(onehot(Y), Y)
    assert ci == {"accuracy": [1.0, 1.0], "brier": [0.0, 0.0]}


def test_interval_contains_the_point_estimate_and_is_repeatable():
    rng = np.random.default_rng(0)
    probs = rng.dirichlet([1, 1, 1], size=len(Y))
    ci = bootstrap_ci(probs, Y)
    accuracy = (probs.argmax(1) == Y).mean()
    brier = ((probs - onehot(Y)) ** 2).sum(1).mean()
    assert ci["accuracy"][0] < accuracy < ci["accuracy"][1]
    assert ci["brier"][0] < brier < ci["brier"][1]
    assert bootstrap_ci(probs, Y) == ci  # seeded


def test_models_are_compared_on_the_same_resamples():
    """Same seed, same matches: a model and an exact copy get identical intervals."""
    rng = np.random.default_rng(1)
    probs = rng.dirichlet([1, 1, 1], size=len(Y))
    assert bootstrap_ci(probs, Y) == bootstrap_ci(probs.copy(), Y)
