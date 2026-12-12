"""Club Elo model used for club fixtures in the prediction league."""

from datetime import date, timedelta

import pytest

from app.ml.club_elo import START, ClubElo, ClubMatch, evaluate, likely_score


def season(start: date, results):
    """results: (home, away, home_goals, away_goals), one a day."""
    return [ClubMatch(start + timedelta(days=i), h, a, hg, ag) for i, (h, a, hg, ag) in enumerate(results)]


STRONG_WEAK = season(date(2024, 8, 1), [(1, 2, 3, 0), (2, 1, 0, 2), (1, 3, 2, 1), (3, 2, 1, 1)] * 20)


def test_winners_gain_rating_and_probabilities_sum_to_one():
    elo = ClubElo(STRONG_WEAK)
    assert elo.ratings[1] > START > elo.ratings[2]
    home, draw, away = elo.probabilities(1, 2)
    assert home > away and abs(home + draw + away - 1) < 1e-9
    assert all(p > 0 for p in (home, draw, away))


def test_home_advantage():
    elo = ClubElo(season(date(2024, 8, 1), [(1, 2, 1, 1), (2, 1, 1, 1)] * 10))
    home, _, away = elo.probabilities(1, 2)
    assert home > away


def test_newcomers_start_below_established_clubs():
    elo = ClubElo(STRONG_WEAK + season(date(2025, 8, 1), [(9, 3, 0, 0)]))
    assert elo.ratings[9] < START
    assert elo.probabilities(1, 99)[0] > elo.probabilities(1, 2)[0] * 0.5  # unknown club: newcomer rating


def test_draw_chance_falls_as_the_gap_grows():
    elo = ClubElo(STRONG_WEAK)
    assert elo.draw_chance(0.5) > elo.draw_chance(0.9)


def test_evaluation_reports_the_test_season_only():
    test = season(date(2025, 8, 1), [(1, 2, 2, 0), (3, 2, 1, 0)] * 5)
    report = evaluate(STRONG_WEAK + test, test_from=date(2025, 8, 1))
    assert report["club_elo"]["n"] == 10
    assert report["club_elo"]["accuracy"] == 1.0
    assert set(report) == {"club_elo", "home_frequency", "uniform"}


@pytest.mark.parametrize(
    ("outcome", "expected"),
    [("home", (2, 0)), ("draw", (1, 1)), ("away", (0, 1))],
)
def test_likely_score_is_the_most_common_one_for_that_result_and_gap(outcome, expected):
    history = [(0.7, 2, 0)] * 5 + [(0.7, 1, 0)] * 3 + [(0.7, 1, 1)] * 4 + [(0.3, 0, 1)] * 3 + [(0.2, 0, 3)] * 9
    assert likely_score(outcome, 0.7 if outcome != "away" else 0.32, history) == expected


def test_likely_score_falls_back_without_history():
    assert likely_score("home", 0.6, []) == (1, 0)
    assert likely_score("draw", 0.5, []) == (1, 1)
