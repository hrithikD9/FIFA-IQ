"""Pre-generate "Ask the match" and "Ask about the club" answers for the suggested
questions, so a demo works with zero AI quota (saved answers never call the AI).

    cd backend && venv/bin/python -m scripts.ask_pregenerate 537785 537790
    cd backend && venv/bin/python -m scripts.ask_pregenerate 537785 --lang en
    cd backend && venv/bin/python -m scripts.ask_pregenerate --team-ids 81 86

Uses backend/.env like the server (AI_PROVIDER and its key, Supabase). Writes the
answer caches (ai_answers, club_ai_answers) and, for clubs, the verified Wikipedia
page (club_wiki_pages) plus the article in api_cache, so the demo needs no outside
call. Wikipedia requests are spaced about a second apart. Answers already saved for the same data are skipped. AI calls are spaced out
for the free tier, and the run stops at the first quota error. Prints counts only:
never a key or an answer.
"""

from __future__ import annotations

import argparse
import asyncio
import logging

from dotenv import load_dotenv

load_dotenv()

from app.services import ask, club_ask  # noqa: E402
from app.services.ai import AIError, AIQuota, get_provider  # noqa: E402
from app.services.club_wiki import close_wiki, get_wiki  # noqa: E402
from app.services.football import close_football_service, get_football_service  # noqa: E402
from app.services.providers import ProviderError  # noqa: E402


WIKI_SPACING = 1.0  # seconds between Wikipedia requests, so a batch run never hits a 429
QUOTA_STOP = "Stopped: the AI's free quota is used up. Run again later; saved answers are kept."


class QuotaUsedUp(Exception):
    pass


async def run_clubs(svc, team_ids: list[int], langs: list[str], spacing: float) -> int:
    """Club answers; returns the number of failed questions, raises QuotaUsedUp."""
    wiki, failures = get_wiki(), 0
    wiki.min_interval = WIKI_SPACING
    for team_id in team_ids:
        for lang in langs:
            saved = already = failed = 0
            for question in club_ask.SUGGESTIONS[lang]:
                called: list[int] = []
                try:
                    out = await club_ask.ask_club(
                        svc, wiki, get_provider, team_id, question, lang, allow_ai_call=lambda: called.append(1) or True
                    )
                except club_ask.Unsupported as exc:
                    reason = "national teams aren't supported yet" if exc.reason == "national" else "no verified Wikipedia page"
                    print(f"team {team_id}: not supported ({reason}), skipped")
                    return failures + 1
                except AIQuota:
                    raise QuotaUsedUp() from None
                except (AIError, ProviderError) as exc:
                    failed += 1
                    print(f"team {team_id} [{lang}]: one question failed ({type(exc).__name__})")
                else:
                    if out["cached"]:
                        already += 1
                    else:
                        saved += 1
                if called:
                    await asyncio.sleep(spacing)
            failures += failed
            print(f"team {team_id} [{lang}]: {saved} saved, {already} already saved, {failed} failed")
    return failures


async def run(match_ids: list[int], langs: list[str], spacing: float, team_ids: list[int] | None = None) -> int:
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
                        print(QUOTA_STOP)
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
        if team_ids:
            failures += await run_clubs(svc, team_ids, langs, spacing)
    except QuotaUsedUp:
        print(QUOTA_STOP)
        return failures + 1
    finally:
        await close_football_service()
        await close_wiki()
    return failures


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("match_ids", nargs="*", type=int, help="football-data.org match ids (finished matches)")
    parser.add_argument("--team-ids", nargs="+", type=int, default=[], help="football-data.org club ids (Ask about the club)")
    parser.add_argument("--lang", nargs="+", choices=sorted(ask.SUGGESTIONS), default=sorted(ask.SUGGESTIONS))
    parser.add_argument("--spacing", type=float, default=6.0, help="seconds between AI calls (free tier)")
    args = parser.parse_args()
    if not args.match_ids and not args.team_ids:
        parser.error("give match ids and/or --team-ids")
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    raise SystemExit(1 if asyncio.run(run(args.match_ids, args.lang, args.spacing, args.team_ids)) else 0)


if __name__ == "__main__":
    main()
