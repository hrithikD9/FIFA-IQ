"""Public homepage data (no sign-in needed)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from app.services.football import FootballService, get_football_service
from app.services.highlights import home_highlights

router = APIRouter()


@router.get("/highlights")
async def highlights(svc: FootballService = Depends(get_football_service)) -> dict[str, Any]:
    """Featured club, the week's biggest matches and top scorers. Parts that can't be loaded are null."""
    return await home_highlights(svc)
