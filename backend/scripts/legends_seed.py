"""Fill the legends tables (supabase_legends.sql) from the committed files in data/legends/.

    cd backend && venv/bin/python -m scripts.legends_seed            # writes with the service role key
    cd backend && venv/bin/python -m scripts.legends_seed --sql out.sql   # or: SQL to run with psql

No network beyond your Supabase project: the files were made by scripts/legends_import.
Each legend is replaced whole, in list order (data/legends.json); legends no longer on the
list are removed. Safe to run again.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path
from typing import Any

from scripts.legends_import import OUT_DIR, load_list

logger = logging.getLogger("legends_seed")
QUOTE = "$legend$"


def records(out_dir: Path = OUT_DIR) -> tuple[list[dict[str, Any]], list[str]]:
    """The imported records in list order, and the QIDs on the list that have no file yet."""
    found, missing = [], []
    for entry in load_list():
        path = out_dir / f"{entry['qid']}.json"
        if path.exists():
            found.append(json.loads(path.read_text(encoding="utf-8")))
        else:
            missing.append(entry["qid"])
    return found, missing


def as_sql(recs: list[dict[str, Any]]) -> str:
    lines = ["begin;"]
    for n, rec in enumerate(recs):
        text = json.dumps(rec, ensure_ascii=False)
        if QUOTE in text:
            raise ValueError(f"{rec['qid']}: contains {QUOTE}")
        lines.append(f"select public.legends_upsert({QUOTE}{text}{QUOTE}::jsonb, {n});")
    keep = ", ".join(f"'{r['qid']}'" for r in recs)
    lines += [f"select public.legends_prune(array[{keep}]::text[]);", "commit;", ""]
    return "\n".join(lines)


def seed(client: Any, recs: list[dict[str, Any]]) -> int:
    for n, rec in enumerate(recs):
        client.rpc("legends_upsert", {"p": rec, "p_sort": n}).execute()
        logger.info("[%d/%d] %s", n + 1, len(recs), rec["name"])
    return client.rpc("legends_prune", {"p_keep": [r["qid"] for r in recs]}).execute().data


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sql", type=Path, help="write SQL to this file instead of writing to Supabase")
    args = parser.parse_args(argv)

    recs, missing = records()
    if missing:
        logger.warning("No imported file yet for %s: run scripts.legends_import first", ", ".join(missing))
    if args.sql:
        args.sql.write_text(as_sql(recs), encoding="utf-8")
        logger.info("Wrote %d legends to %s", len(recs), args.sql)
    else:
        from app.database import supabase  # needs SUPABASE_URL and the service role key

        removed = seed(supabase, recs)
        logger.info("Seeded %d legends; removed %s no longer on the list", len(recs), removed)
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
