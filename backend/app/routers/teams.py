from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from app.database import supabase
from app.models.team import Team
from app.services.football import FootballService, get_football_service
from app.services.providers import ProviderError

router = APIRouter()
logger = logging.getLogger(__name__)


def _normalize_team_payload(payload: Any) -> Team:
    """Validate and convert a Supabase row into a Team model."""
    return Team.model_validate(payload)


@router.get("/", response_model=list[Team], status_code=status.HTTP_200_OK, tags=["Legacy (deprecated)"], deprecated=True)
def get_all_teams() -> list[Team]:
    """Fetch all teams from Supabase."""
    try:
        response = supabase.table("teams").select("*").order("name").execute()
        return [_normalize_team_payload(row) for row in response.data or []]
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Teams Router Error: {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Something went wrong on the server. Please try again.",
        ) from exc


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


@router.get("/{team_id}", response_model=Team, status_code=status.HTTP_200_OK, tags=["Legacy (deprecated)"], deprecated=True)
def get_team_by_id(team_id: int) -> Team:
    """Fetch a single team by ID from Supabase."""
    try:
        response = supabase.table("teams").select("*").eq("id", team_id).limit(1).execute()
        team_data = (response.data or [None])[0]

        if not team_data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Team with id {team_id} not found.",
            )

        return _normalize_team_payload(team_data)
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Teams Router Error: {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Something went wrong on the server. Please try again.",
        ) from exc
        
