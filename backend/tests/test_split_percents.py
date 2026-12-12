"""Shown percentages of a home/draw/away split always add up to 100."""

import random

from app.services.grading import split_percents


def test_largest_remainder_rounding_sums_to_100():
    assert split_percents(0.8155, 0.1365, 0.048) == (81, 14, 5)  # one by one: 82 + 14 + 5 = 101
    assert split_percents(1 / 3, 1 / 3, 1 / 3) == (34, 33, 33)  # one by one: 99
    assert split_percents(0.5, 0.25, 0.25) == (50, 25, 25)
    assert split_percents(0, 0, 0) == (0, 0, 0)
    rng = random.Random(1)
    for _ in range(500):
        a = rng.random()
        b = rng.random() * (1 - a)
        probs = (a, b, 1 - a - b)
        shown = split_percents(*probs)
        assert sum(shown) == 100
        assert all(abs(s - p * 100) < 1 for s, p in zip(shown, probs))
