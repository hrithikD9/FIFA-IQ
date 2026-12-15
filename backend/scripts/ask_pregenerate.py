"""Pre-generate "Ask the match" answers for the suggested questions, so a demo works
with zero AI quota (saved answers never call the AI).

    cd backend && venv/bin/python -m scripts.ask_pregenerate 537785 537790
    cd backend && venv/bin/python -m scripts.ask_pregenerate 537785 --lang en

Uses backend/.env like the server (AI_PROVIDER and its key, Supabase). Writes only
the ai_answers table. Answers already saved for the same facts are skipped. Calls
are spaced out for the free tier, and the run stops at the first quota error.
Prints counts only: never a key or an answer.
"""

from __future__ import annotations

import argparse
import asyncio
import logging

from dotenv import load_dotenv

load_dotenv()

from app.services import ask  # noqa: E402
from app.services.ai import AIError, AIQuota, get_provider  # noqa: E402
from app.services.football import close_football_service, get_football_service  # noqa: E402
from app.services.providers import ProviderError  # noqa: E402


async def run(match_ids: list[int], langs: list[str], spacing: float) -> int:
    svc = get_football_service()
    failures = 0
    try:
        for match_id in match_ids:
            for lang in langs:
                saved = already = failed = 0
                for question in ask.SUGGESTIONS[lang]:
                    called: list[int] = []
                    try:
                        out = await ask.ask(svc, get_provider, match_id, question, lang, allow_ai_call=lambda: called.append(1) or True)
                    except ask.NotFinished:
                        print(f"match {match_id}: not finished yet, skipped")
                        break
                    except AIQuota:
                        print("Stopped: the AI's free quota is used up. Run again later; saved answers are kept.")
                        return failures + 1
                    except (AIError, ProviderError) as exc:
                        failed += 1
                        print(f"match {match_id} [{lang}]: one question failed ({type(exc).__name__})")
                    else:
                        if out["cached"]:
                            already += 1
                        else:
                            saved += 1
                    if called:
                        await asyncio.sleep(spacing)
                failures += failed
                print(f"match {match_id} [{lang}]: {saved} saved, {already} already saved, {failed} failed")
    finally:
        await close_football_service()
    return failures


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("match_ids", nargs="+", type=int, help="football-data.org match ids (finished matches)")
    parser.add_argument("--lang", nargs="+", choices=sorted(ask.SUGGESTIONS), default=sorted(ask.SUGGESTIONS))
    parser.add_argument("--spacing", type=float, default=6.0, help="seconds between AI calls (free tier)")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    raise SystemExit(1 if asyncio.run(run(args.match_ids, args.lang, args.spacing)) else 0)


if __name__ == "__main__":
    main()
