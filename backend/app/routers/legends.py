"""Legends page: the GOAT and the Hall of Fame (see services/legends.py).

Public, like the history page: everything here is from the database, never an external API.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.services import legends
from app.services.football import FootballService, get_football_service

router = APIRouter()
logger = logging.getLogger(__name__)

QID = re.compile(r"^Q[1-9][0-9]{0,11}$")
_UNAVAILABLE = "Legends aren't available right now. Please try again in a moment."


@router.get("")
async def list_legends(
    era: int | None = Query(None, ge=1850, le=2090, description="A decade, e.g. 1970: anyone with first-team seasons in the 1970s"),
    nation: str | None = Query(None, max_length=60, description="Nation name or code"),
    continent: str | None = Query(None, max_length=30),
    position: Literal["Goalkeeper", "Defender", "Midfielder", "Forward"] | None = None,
    club: str | None = Query(None, max_length=80, description="Wikidata id or part of a first-team club's name"),
    q: str | None = Query(None, max_length=80, description="Name, nation or club"),
    page: int = Query(1, ge=1, le=100),
) -> dict[str, Any]:
    if era is not None and era % 10:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "era must be a decade, e.g. 1970")
    try:
        return await legends.legends_page(era=era, nation=nation, continent=continent, position=position, club=club, q=q, page=page)
    except Exception:
        logger.exception("Legends list failed")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, _UNAVAILABLE) from None


@router.get("/{legend_id}")
async def get_legend(legend_id: str, svc: FootballService = Depends(get_football_service)) -> dict[str, Any]:
    if not QID.match(legend_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Legend not found")
    try:
        record = await legends.legend_detail(legend_id)
    except Exception:
        logger.exception("Legend %s failed", legend_id)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, _UNAVAILABLE) from None
    if record is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Legend not found")
    return await legends.with_crests(record, svc.onboarding_catalog)
