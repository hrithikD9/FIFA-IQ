"""Train the FIFA-IQ deep-learning match outcome model (international matches).

    cd ml && venv/bin/python train.py
    cd ml && venv/bin/python train.py --report-only   # rewrite the reports from the saved model, no retraining

Data:  backend/app/ml/data/results.csv (international results since 1872).
Split: train 1994-2022 | validation 2023 -> World Cup 2026 start (early stopping)
       | test: the 104 matches of the 2026 FIFA World Cup (never seen in training).
Model: MLP 20 -> 64 -> 32 -> 3 (ReLU, dropout), softmax over home win / draw / away win.

Outputs:
  backend/app/ml/artifacts/model.npz  weights + feature normalisation (served with NumPy)
  backend/app/ml/artifacts/meta.json  version, data cut-off, metrics
  ml/reports/evaluation.{json,md}     model vs baselines on validation and test
"""

from __future__ import annotations

import json
import random
import sys
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.ml.evaluation import BOOTSTRAP_SAMPLES, bootstrap_ci  # noqa: E402
from app.ml.features import FEATURE_NAMES, FeatureEngine, Match, load_matches  # noqa: E402

DATA = ROOT / "backend/app/ml/data/results.csv"
ARTIFACTS = ROOT / "backend/app/ml/artifacts"
REPORTS = ROOT / "ml/reports"

VERSION = "dl-1.0"
TRAIN_FROM = date(1994, 1, 1)
VALID_FROM = date(2023, 1, 1)
CUTOFF = date(2026, 6, 11)  # 2026 World Cup kick-off: nothing from here on is trained on
SEED = 42
HIDDEN = (64, 32)
DROPOUT = 0.15
LR = 1e-3
WEIGHT_DECAY = 1e-4
BATCH = 256
MAX_EPOCHS = 200
PATIENCE = 15
LABELS = ("home", "draw", "away")


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def build_rows(engine: FeatureEngine, matches: list[Match], mirror_neutral: bool) -> tuple[np.ndarray, np.ndarray]:
    """Feature rows + labels. Neutral matches are optionally mirrored (teams swapped),
    so the model cannot learn a fake 'home' side at neutral venues."""
    xs, ys = [], []
    for m in matches:
        xs.append(engine.features(m.home, m.away, m.neutral, m.kind, m.day))
        ys.append(m.outcome)
        if mirror_neutral and m.neutral:
            xs.append(engine.features(m.away, m.home, True, m.kind, m.day))
            ys.append(2 - m.outcome)
    return np.asarray(xs, dtype=np.float32), np.asarray(ys, dtype=np.int64)


class MLP(nn.Module):
    def __init__(self, n_in: int):
        super().__init__()
        layers, prev = [], n_in
        for h in HIDDEN:
            layers += [nn.Linear(prev, h), nn.ReLU(), nn.Dropout(DROPOUT)]
            prev = h
        layers.append(nn.Linear(prev, 3))
        self.net = nn.Sequential(*layers)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


def metrics(probs: np.ndarray, y: np.ndarray) -> dict[str, float]:
    eps = 1e-12
    onehot = np.eye(3)[y]
    return {
        "n": int(len(y)),
        "accuracy": round(float((probs.argmax(1) == y).mean()), 4),
        "log_loss": round(float(-np.log(probs[np.arange(len(y)), y] + eps).mean()), 4),
        "brier": round(float(((probs - onehot) ** 2).sum(1).mean()), 4),
    }


def calibration(probs: np.ndarray, y: np.ndarray, bins: int = 5) -> list[dict[str, float]]:
    """Confidence of the predicted class vs how often it was right, per bin."""
    conf, pred = probs.max(1), probs.argmax(1)
    edges = np.linspace(1 / 3, 1, bins + 1)
    out = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        mask = (conf >= lo) & (conf < hi if hi < 1 else conf <= hi)
        if mask.sum():
            out.append(
                {
                    "range": f"{lo:.2f}-{hi:.2f}",
                    "n": int(mask.sum()),
                    "confidence": round(float(conf[mask].mean()), 3),
                    "accuracy": round(float((pred[mask] == y[mask]).mean()), 3),
                }
            )
    return out


def train_softmax(model: nn.Module, xtr, ytr, xva, yva) -> tuple[nn.Module, int]:
    opt = torch.optim.Adam(model.parameters(), lr=LR, weight_decay=WEIGHT_DECAY)
    loss_fn = nn.CrossEntropyLoss()
    xtr_t, ytr_t = torch.from_numpy(xtr), torch.from_numpy(ytr)
    xva_t, yva_t = torch.from_numpy(xva), torch.from_numpy(yva)
    best, best_state, best_epoch, waited = float("inf"), None, 0, 0
    for epoch in range(1, MAX_EPOCHS + 1):
        model.train()
        order = torch.randperm(len(xtr_t))
        for i in range(0, len(order), BATCH):
            idx = order[i : i + BATCH]
            opt.zero_grad()
            loss_fn(model(xtr_t[idx]), ytr_t[idx]).backward()
            opt.step()
        model.eval()
        with torch.no_grad():
            val = loss_fn(model(xva_t), yva_t).item()
        if val < best - 1e-5:
            best, best_epoch, waited = val, epoch, 0
            best_state = {k: v.clone() for k, v in model.state_dict().items()}
        else:
            waited += 1
            if waited >= PATIENCE:
                break
    model.load_state_dict(best_state)
    model.eval()
    return model, best_epoch


def predict(model: nn.Module, x: np.ndarray) -> np.ndarray:
    with torch.no_grad():
        return torch.softmax(model(torch.from_numpy(x)), dim=1).numpy()


def predict_matches(model: nn.Module, engine: FeatureEngine, matches: list[Match], norm) -> np.ndarray:
    """Same as serving: at neutral venues, average with the swapped fixture (flipped back)."""
    x, _ = build_rows(engine, matches, mirror_neutral=False)
    probs = predict(model, norm(x))
    neutral = np.array([m.neutral for m in matches])
    if neutral.any():
        swapped = np.asarray(
            [engine.features(m.away, m.home, True, m.kind, m.day) for m in matches if m.neutral], dtype=np.float32
        )
        probs[neutral] = (probs[neutral] + predict(model, norm(swapped))[:, ::-1]) / 2
    return probs


def load_saved_mlp(n_in: int) -> tuple[nn.Module, np.ndarray, np.ndarray]:
    """The served model (artifacts/model.npz) as a PyTorch module, with its feature normalisation."""
    arrays = np.load(ARTIFACTS / "model.npz")
    mlp = MLP(n_in)
    for i, layer in enumerate(m for m in mlp.net if isinstance(m, nn.Linear)):
        layer.weight.data = torch.from_numpy(arrays[f"W{i}"])
        layer.bias.data = torch.from_numpy(arrays[f"b{i}"])
    mlp.eval()
    return mlp, arrays["mean"], arrays["std"]


def headline(metrics_by_split: dict) -> dict:
    """Metrics without calibration / intervals, as stored in meta.json."""
    return {k: {m: {kk: vv for kk, vv in v.items() if kk not in ("calibration", "ci95")} for m, v in r.items()} for k, r in metrics_by_split.items()}


def main(report_only: bool = False) -> None:
    """Train, export and report; with report_only, reload the saved model and only rewrite the reports.

    report_only refits the small Elo baseline (it is not saved) and stops without
    writing anything if the reproduced metrics differ from meta.json.
    """
    set_seed(SEED)
    matches = load_matches(DATA)
    engine = FeatureEngine(matches)

    train_m = [m for m in matches if TRAIN_FROM <= m.day < VALID_FROM]
    valid_m = [m for m in matches if VALID_FROM <= m.day < CUTOFF]
    test_m = [m for m in matches if m.tournament == "FIFA World Cup" and m.day.year == 2026]
    assert len(test_m) == 104, f"expected 104 World Cup 2026 matches, found {len(test_m)}"

    xtr, ytr = build_rows(engine, train_m, mirror_neutral=True)
    xva, yva = build_rows(engine, valid_m, mirror_neutral=False)
    xte, yte = build_rows(engine, test_m, mirror_neutral=False)

    if report_only:
        mlp, mean, std = load_saved_mlp(xtr.shape[1])
    else:
        mean, std = xtr.mean(0), xtr.std(0) + 1e-6
    norm = lambda x: ((x - mean) / std).astype(np.float32)  # noqa: E731
    xtr_n, xva_n, xte_n = norm(xtr), norm(xva), norm(xte)

    # --- deep-learning model --------------------------------------------------
    if not report_only:
        mlp, epochs = train_softmax(MLP(xtr.shape[1]), xtr_n, ytr, xva_n, yva)

    # --- baselines -------------------------------------------------------------
    set_seed(SEED)
    elo_cols = [FEATURE_NAMES.index("elo_diff_adj"), FEATURE_NAMES.index("neutral")]
    elo_lr, _ = train_softmax(nn.Linear(2, 3), xtr_n[:, elo_cols], ytr, xva_n[:, elo_cols], yva)
    priors = np.bincount(ytr, minlength=3) / len(ytr)

    results = {}
    for name, ms, x_n, y in (("validation", valid_m, xva_n, yva), ("test_world_cup_2026", test_m, xte_n, yte)):
        dl_probs = predict_matches(mlp, engine, ms, norm)
        elo_probs = predict(elo_lr, x_n[:, elo_cols])
        results[name] = {
            "deep_learning": {**metrics(dl_probs, y), "calibration": calibration(dl_probs, y)},
            "elo_logistic": metrics(elo_probs, y),
            "class_frequency": metrics(np.tile(priors, (len(y), 1)), y),
            "uniform": metrics(np.full((len(y), 3), 1 / 3), y),
        }
        if name == "test_world_cup_2026":
            results[name]["deep_learning"]["ci95"] = bootstrap_ci(dl_probs, y)
            results[name]["elo_logistic"]["ci95"] = bootstrap_ci(elo_probs, y)

    if report_only:
        meta = json.loads((ARTIFACTS / "meta.json").read_text())
        if headline(results) != meta["metrics"]:
            raise SystemExit("Reproduced metrics differ from meta.json; reports not rewritten. Run a full train.py.")
        write_reports(meta, results)
        return

    # --- export (NumPy weights for serving) -------------------------------------
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    linears = [m for m in mlp.net if isinstance(m, nn.Linear)]
    arrays = {"mean": mean, "std": std}
    for i, layer in enumerate(linears):
        arrays[f"W{i}"] = layer.weight.detach().numpy()
        arrays[f"b{i}"] = layer.bias.detach().numpy()
    np.savez(ARTIFACTS / "model.npz", **arrays)

    meta = {
        "version": VERSION,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "architecture": f"MLP {len(FEATURE_NAMES)}-{'-'.join(map(str, HIDDEN))}-3, ReLU, dropout {DROPOUT}",
        "features": list(FEATURE_NAMES),
        "labels": list(LABELS),
        "train_period": [TRAIN_FROM.isoformat(), (VALID_FROM).isoformat()],
        "validation_period": [VALID_FROM.isoformat(), CUTOFF.isoformat()],
        "training_cutoff": CUTOFF.isoformat(),
        "data_last_match": engine.last_day.isoformat(),
        "train_rows": int(len(ytr)),
        "best_epoch": epochs,
        "metrics": headline(results),
    }
    (ARTIFACTS / "meta.json").write_text(json.dumps(meta, indent=2))
    write_reports(meta, results)


def write_reports(meta: dict, results: dict) -> None:
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "evaluation.json").write_text(json.dumps({"meta": meta, "results": results}, indent=2))
    (REPORTS / "evaluation.md").write_text(render_report(meta, results))
    print(render_report(meta, results))


def render_report(meta: dict, results: dict) -> str:
    lines = [
        f"# FIFA-IQ model evaluation: {meta['version']}",
        "",
        f"- Model: {meta['architecture']}, best epoch {meta['best_epoch']}, {meta['train_rows']:,} training rows",
        f"- Train {meta['train_period'][0]} to {meta['train_period'][1]}; validation to {meta['training_cutoff']} (early stopping)",
        "- Test: all 104 matches of the 2026 FIFA World Cup, never used in training. Features use only matches before each game.",
        "- Brier is the 3-outcome Brier score (0 perfect, 0.667 for uniform guessing). Lower log loss / Brier is better.",
        "",
    ]
    for split, rows in results.items():
        lines += [f"## {split.replace('_', ' ').title()}", "", "| Model | n | Accuracy | Log loss | Brier |", "|---|---|---|---|---|"]
        for name, m in rows.items():
            lines.append(f"| {name.replace('_', ' ')} | {m['n']} | {m['accuracy']:.1%} | {m['log_loss']:.3f} | {m['brier']:.3f} |")
        cal = rows["deep_learning"].get("calibration", [])
        if cal:
            lines += ["", "Calibration (deep learning): predicted confidence vs actual hit rate", "", "| Confidence | n | Avg confidence | Hit rate |", "|---|---|---|---|"]
            lines += [f"| {c['range']} | {c['n']} | {c['confidence']:.2f} | {c['accuracy']:.2f} |" for c in cal]
        with_ci = {name: m for name, m in rows.items() if "ci95" in m}
        if with_ci:
            lines += [
                "",
                f"95% bootstrap intervals ({BOOTSTRAP_SAMPLES:,} resamples of the {rows['deep_learning']['n']} matches, "
                "the same resamples for each model)",
                "",
                "| Model | Accuracy | 95% interval | Brier | 95% interval |",
                "|---|---|---|---|---|",
            ]
            for name, m in with_ci.items():
                (a_lo, a_hi), (b_lo, b_hi) = m["ci95"]["accuracy"], m["ci95"]["brier"]
                lines.append(
                    f"| {name.replace('_', ' ')} | {m['accuracy']:.1%} | {a_lo:.1%} to {a_hi:.1%} | {m['brier']:.3f} | {b_lo:.3f} to {b_hi:.3f} |"
                )
        lines.append("")
    uniform = " / ".join(dict.fromkeys(f"{rows['uniform']['accuracy']:.1%}" for rows in results.values()))
    lines += [
        f"Note on the uniform baseline: it gives every outcome the same probability, so its accuracy ({uniform} in both splits)",
        'only reflects ties defaulting to the first outcome, "home". Its Brier score of 0.667 is the meaningful number.',
        "",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    main(report_only="--report-only" in sys.argv[1:])
