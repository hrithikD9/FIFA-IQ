"""Run the notifier's prediction-league step once, now.

    cd backend && venv/bin/python -m scripts.league_refresh

Rebuilds club Elo (about 24 football-data requests on a cold cache, paced for
the free tier, then cached in api_cache) and records the model's picks for the
coming week's fixtures. Uses backend/.env like the server. The running server
keeps its own ratings in memory: it rebuilds them quickly from the cached
seasons on its next notifier run, or use POST /api/v1/admin/league/refresh.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone

from dotenv import load_dotenv

load_dotenv()

from app.services import league  # noqa: E402
from app.services.football import get_football_service  # noqa: E402


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    result = asyncio.run(league.refresh_now(get_football_service(), datetime.now(timezone.utc)))
    print(f"Club Elo built from {result['club_elo_matches']:,} matches; model picks for {result['model_picks']} fixtures.")


if __name__ == "__main__":
    main()
