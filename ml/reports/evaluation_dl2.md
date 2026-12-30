# FIFA-IQ model evaluation: dl-2.0

- Model: the average of 3 networks, 232-256-128-64-3, ReLU, dropout 0.4, trained on result and goals
- Trained on 29,946 internationals from 1994 up to 2026-06-11, and on none after that
- Notebook: `ml/notebooks/match_model_dl2.ipynb`. Data: martj42/international_results, CC0
- Inputs of a match use only matches before its day. Brier is the 3-outcome Brier score (0 perfect, 0.667 for guessing). Lower log loss and Brier are better.

## The served weights: matches they never saw

### 2026 World Cup, 104 matches

| Model | Right | Accuracy | Log loss | Brier |
|---|---|---|---|---|
| dl-2.0 | 71 of 104 | 68.3% | 0.830 | 0.488 |
| Elo alone | 68 of 104 | 65.4% | 0.850 | 0.497 |
| network with 20 inputs | 69 of 104 | 66.3% | 0.845 | 0.492 |

The difference is a few matches, so this test alone doesn't show that one model is better. 95% bootstrap intervals of dl-2.0
(10,000 resamples of the 104 matches): accuracy 59.6% to 76.9%, Brier 0.419 to 0.561.

### All 649 internationals since 2026-06-11, with that World Cup

| Model | Accuracy | Log loss | Brier |
|---|---|---|---|
| dl-2.0 | 63.9% | 0.842 | 0.492 |
| Elo alone | 62.4% | 0.856 | 0.500 |
| network with 20 inputs | 63.3% | 0.850 | 0.496 |

## The kind of network: a bigger test

8,588 internationals since June 2018. **This isn't a test of the served weights:** for each period the networks were trained again, only on
earlier matches. It shows how good this kind of network is, compared with others on the same matches. Its percentages can't be compared with those
of the 2026 World Cup above or of `evaluation.md` (dl-1.0): those are other matches.

| Model | Accuracy | Log loss | Brier |
|---|---|---|---|
| Elo alone | 60.6% | 0.869 | 0.510 |
| network with 20 inputs | 60.7% | 0.860 | 0.505 |
| wide, 232 inputs | 61.4% | 0.851 | 0.499 |
| sequence, last 15 matches | 60.9% | 0.859 | 0.504 |
| wide + sequence | 61.1% | 0.852 | 0.500 |
| boosted trees, 232 inputs | 61.2% | 0.854 | 0.501 |

Only the World Cups of 2018, 2022 and 2026 in it:

| Model | Accuracy | Log loss | Brier |
|---|---|---|---|
| Elo alone | 59.5% | 0.948 | 0.556 |
| network with 20 inputs | 59.5% | 0.950 | 0.558 |
| wide, 232 inputs | 59.5% | 0.927 | 0.543 |
| sequence, last 15 matches | 58.2% | 0.951 | 0.558 |
| wide + sequence | 59.9% | 0.936 | 0.549 |
| boosted trees, 232 inputs | 59.5% | 0.920 | 0.540 |
