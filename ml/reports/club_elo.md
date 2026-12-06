# Club Elo model: held-back season

- Fitted on PD, PL, BL1, SA, FL1, CL seasons 2023/24 and 2024/25; tested on every 2025/26 match (predicted before the ratings learn its result).
- 5,756 finished matches in all. Brier is the 3-outcome Brier score (lower is better).
- 95% bootstrap intervals: 10,000 resamples of the test matches, the same for each model.

| Model | n | Accuracy | 95% interval | Log loss | Brier | 95% interval |
|---|---|---|---|---|---|---|
| club elo | 1940 | 51.4% | 49.2% to 53.6% | 1.006 | 0.596 | 0.579 to 0.612 |
| home frequency | 1940 | 44.6% | 42.4% to 46.8% | 1.069 | 0.646 | 0.639 to 0.653 |
| uniform | 1940 | 44.6% | 42.4% to 46.8% | 1.099 | 0.667 | 0.667 to 0.667 |
