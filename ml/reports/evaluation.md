# FIFA-IQ model evaluation: dl-1.0

- Model: MLP 20-64-32-3, ReLU, dropout 0.15, best epoch 16, 33,590 training rows
- Train 1994-01-01 to 2023-01-01; validation to 2026-06-11 (early stopping)
- Test: all 104 matches of the 2026 FIFA World Cup, never used in training. Features use only matches before each game.
- Brier is the 3-outcome Brier score (0 perfect, 0.667 for uniform guessing). Lower log loss / Brier is better.

## Validation

| Model | n | Accuracy | Log loss | Brier |
|---|---|---|---|---|
| deep learning | 3628 | 60.7% | 0.857 | 0.504 |
| elo logistic | 3628 | 60.4% | 0.868 | 0.510 |
| class frequency | 3628 | 47.1% | 1.054 | 0.636 |
| uniform | 3628 | 47.1% | 1.099 | 0.667 |

Calibration (deep learning): predicted confidence vs actual hit rate

| Confidence | n | Avg confidence | Hit rate |
|---|---|---|---|
| 0.33-0.47 | 954 | 0.40 | 0.41 |
| 0.47-0.60 | 864 | 0.53 | 0.51 |
| 0.60-0.73 | 763 | 0.67 | 0.64 |
| 0.73-0.87 | 685 | 0.80 | 0.79 |
| 0.87-1.00 | 362 | 0.92 | 0.93 |

## Test World Cup 2026

| Model | n | Accuracy | Log loss | Brier |
|---|---|---|---|---|
| deep learning | 104 | 66.3% | 0.838 | 0.488 |
| elo logistic | 104 | 64.4% | 0.860 | 0.501 |
| class frequency | 104 | 47.1% | 1.054 | 0.636 |
| uniform | 104 | 47.1% | 1.099 | 0.667 |

Calibration (deep learning): predicted confidence vs actual hit rate

| Confidence | n | Avg confidence | Hit rate |
|---|---|---|---|
| 0.33-0.47 | 22 | 0.41 | 0.36 |
| 0.47-0.60 | 35 | 0.54 | 0.71 |
| 0.60-0.73 | 25 | 0.67 | 0.76 |
| 0.73-0.87 | 20 | 0.78 | 0.80 |
| 0.87-1.00 | 2 | 0.87 | 0.50 |

95% bootstrap intervals (10,000 resamples of the 104 matches, the same resamples for each model)

| Model | Accuracy | 95% interval | Brier | 95% interval |
|---|---|---|---|---|
| deep learning | 66.3% | 56.7% to 75.0% | 0.488 | 0.416 to 0.564 |
| elo logistic | 64.4% | 54.8% to 73.1% | 0.501 | 0.428 to 0.575 |

Note on the uniform baseline: it gives every outcome the same probability, so its accuracy (47.1% in both splits)
only reflects ties defaulting to the first outcome, "home". Its Brier score of 0.667 is the meaningful number.
