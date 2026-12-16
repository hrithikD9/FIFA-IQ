"""scripts/legends_seed.py: the committed files go to the database in list order, offline."""

import json

from scripts import legends_seed
from tests.fake_supabase import FakeSupabase


def test_records_follow_the_list_and_report_missing_files(tmp_path, monkeypatch):
    monkeypatch.setattr(legends_seed, "load_list", lambda: [{"qid": "Q615"}, {"qid": "Q12897"}, {"qid": "Q17515"}])
    (tmp_path / "Q17515.json").write_text(json.dumps({"qid": "Q17515", "name": "Diego Maradona"}))
    (tmp_path / "Q615.json").write_text(json.dumps({"qid": "Q615", "name": "Lionel Messi"}))
    (tmp_path / "ATTRIBUTION.md").write_text("not a legend")
    recs, missing = legends_seed.records(tmp_path)
    assert [r["qid"] for r in recs] == ["Q615", "Q17515"] and missing == ["Q12897"]


def test_seed_upserts_in_order_then_prunes():
    db, calls = FakeSupabase(), []
    db.functions["legends_upsert"] = lambda tables, p: calls.append(("upsert", p["p"]["qid"], p["p_sort"]))
    db.functions["legends_prune"] = lambda tables, p: calls.append(("prune", p["p_keep"])) or 2
    removed = legends_seed.seed(db, [{"qid": "Q615", "name": "Lionel Messi"}, {"qid": "Q12897", "name": "Pelé"}])
    assert calls == [("upsert", "Q615", 0), ("upsert", "Q12897", 1), ("prune", ["Q615", "Q12897"])] and removed == 2


def test_sql_output_is_one_transaction_with_literal_json():
    sql = legends_seed.as_sql([{"qid": "Q615", "name": "Lionel Messi", "bio": {"en": {"text": "It's \"Leo\""}}}])
    assert sql.startswith("begin;\n") and sql.endswith("commit;\n")
    assert """select public.legends_upsert($legend${"qid": "Q615", "name": "Lionel Messi", "bio": {"en": {"text": "It's \\"Leo\\""}}}$legend$::jsonb, 0);""" in sql
    assert "select public.legends_prune(array['Q615']::text[]);" in sql


def test_every_committed_file_is_on_the_list():
    recs, missing = legends_seed.records()
    assert len(recs) >= 101 and recs[0]["qid"] == "Q615" and recs[0]["goat"] is True and missing == []
