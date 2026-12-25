from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from app.services.football import FootballService, get_football_service
from app.services.providers import ProviderError

router = APIRouter()


@router.get("/catalog", status_code=status.HTTP_200_OK)
async def team_catalog(svc: FootballService = Depends(get_football_service)) -> list[dict[str, Any]]:
    """Clubs (top five leagues) and national teams for choosing favourites at signup.

    Public, because new users pick favourites before signing in. Backed by the
    24-hour football cache, so it costs at most a few provider calls per day.
    """
    try:
        return await svc.onboarding_catalog()
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc


@router.get("/catalog/{team_id}/squad", status_code=status.HTTP_200_OK)
async def catalog_squad(team_id: int, svc: FootballService = Depends(get_football_service)) -> list[dict[str, Any]]:
    """Players of a catalogue club, so new users can pick players to follow at signup.

    Public, limited to catalogue clubs and cached for 24 hours.
    """
    try:
        return await svc.catalog_squad(team_id)
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.public_message) from exc
