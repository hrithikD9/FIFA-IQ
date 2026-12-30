"""The numbers about dl-2.0 in the README and the report are those of its JSON, and nothing sells the bigger test as one of the served weights."""

import importlib.util
import json
import re
from pathlib import Path

import pytest

from app.ml.dl_predictor import DATA, EXPECTED_HEADER, EXTRAS, MIN_ROWS, WIDE_ARTIFACTS
from app.ml.features import load_matches

ROOT = Path(__file__).resolve().parents[2]
META = json.loads((WIDE_ARTIFACTS / "match_model.json").read_text(encoding="utf-8"))
README = (ROOT / "README.md").read_text(encoding="utf-8")
REPORT = (ROOT / "ml/reports/evaluation_dl2.md").read_text(encoding="utf-8")
CUP = META["test_after_cutoff"]["World Cup 2026"]


def test_the_readme_has_the_numbers_of_the_json():
    model, elo, small = (CUP[k] for k in ("dl-2.0", "Elo only", "today's size, 20 inputs"))
    n, right = CUP["n"], [round(m["accuracy"] * CUP["n"]) for m in (model, elo, small)]
    said = next(line for line in README.splitlines() if line.startswith("> **Prediction model"))
    for part in (
        f"the average of {META['networks']} neural networks with {len(META['inputs'])} inputs",
        f"trained on {META['trained_on']['matches']:,} internationals from {META['trained_on']['from']} up to 11 June 2026",
        f"{n} matches it never saw**, it had {right[0]} results right ({model['accuracy']:.1%}), against {right[1]} for Elo alone and {right[2]} for a network",
        "a difference of only a few matches",
        f"Brier score there is {model['brier']:.3f}, against {elo['brier']:.3f} for Elo alone",
    ):
        assert part in said
    assert META["training_cutoff"] == "2026-06-11"
    assert "66.3%" not in said  # dl-1.0's, on other matches than the bigger test


def test_the_bigger_test_is_not_presented_as_one_of_the_served_weights():
    bigger = META["test"]["all since 2018-06"]
    ours, elo = (f"{bigger[k]['accuracy']:.1%}" for k in ("wide, 232 inputs", "Elo only"))
    n = sum("2018-06-01" <= m.day.isoformat() <= META["data_last_match"] for m in load_matches(DATA))
    # The daily and yearly updates can add an old match that was missing; the text keeps the number of the test.
    assert n == pytest.approx(8588, abs=50)
    assert f"on 8,588 internationals since June 2018, gives {ours} against {elo} for Elo alone" in README
    assert "not a test of the weights on this site" in README
    assert "8,588 internationals since June 2018. **This isn't a test of the served weights:**" in REPORT


def test_the_report_has_the_numbers_of_the_json():
    for scores in (*META["test_after_cutoff"].values(), *META["test"].values()):
        for s in scores.values():
            if isinstance(s, dict):
                assert f"| {s['accuracy']:.1%} | {s['log loss']:.3f} | {s['brier']:.3f} |" in REPORT
    assert f"## The served weights: matches they never saw\n\n### 2026 World Cup, {CUP['n']} matches" in REPORT


def test_the_notebook_and_the_source_of_the_data_are_there():
    notebook = json.loads((ROOT / "ml/notebooks/match_model_dl2.ipynb").read_text(encoding="utf-8"))
    code = "".join("".join(c["source"]) for c in notebook["cells"] if c["cell_type"] == "code")
    assert re.search(r"^def match_inputs\(", code, re.M)
    assert "martj42/international_results" in README and "public domain (CC0)" in README


def test_update_data_checks_the_same_as_the_daily_job():
    spec = importlib.util.spec_from_file_location("update_data", ROOT / "ml/update_data.py")
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    assert script.EXPECTED == {DATA.name: (EXPECTED_HEADER, MIN_ROWS), **EXTRAS}
    assert script.FOLDER == DATA.parent
