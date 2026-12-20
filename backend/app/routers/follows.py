"""Following clubs, national teams and players.

The backend uses the service-role key (which bypasses row-level security), so
every query here is filtered by the authenticated user's id.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Path, status
from pydantic import BaseModel, Field, field_validator
from starlette.concurrency import run_in_threadpool

from app.core.security import get_current_user
from app.database import supabase

router = APIRouter()
logger = logging.getLogger(__name__)

EntityType = Literal["club", "national_team", "player"]
MAX_FOLLOWS = 200
MAX_META_KEYS = 8
MAX_META_BYTES = 1024
_COLUMNS = "entity_type, entity_id, name, crest, meta, created_at"


class FollowIn(BaseModel):
    entity_type: EntityType
    entity_id: int = Field(..., ge=1)
    name: str = Field(..., min_length=1, max_length=120)
    crest: str | None = Field(default=None, max_length=500)
    meta: dict[str, Any] = Field(default_factory=dict)

    @field_validator("meta")
    @classmethod
    def small_meta(cls, value: dict[str, Any]) -> dict[str, Any]:
        """A few labels (league, team, position): at most 8 keys and 1 KB, so a row can't hold a large blob."""
        if len(value) > MAX_META_KEYS:
            raise ValueError(f"meta can have at most {MAX_META_KEYS} keys.")
        if len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()) > MAX_META_BYTES:
            raise ValueError(f"meta can be at most {MAX_META_BYTES} bytes.")
        return value


def seed_rows(user_id: str, favorites: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Follow rows for the club, national team and players chosen at sign-up."""
    favorites = favorites or {}
    rows: list[dict[str, Any]] = []
    club = favorites.get("club") or {}
    if club.get("id"):
        rows.append(
            {"entity_type": "club", "entity_id": club["id"], "name": club.get("name") or "Club",
             "crest": club.get("crest"), "meta": {"league": club.get("league"), "favourite": True}}
        )
    nation = favorites.get("national_team") or {}
    if nation.get("id"):
        rows.append(
            {"entity_type": "national_team", "entity_id": nation["id"], "name": nation.get("name") or "National team",
             "crest": nation.get("crest"), "meta": {"favourite": True}}
        )
    for p in favorites.get("players") or []:
        if p.get("id"):
            rows.append(
                {"entity_type": "player", "entity_id": p["id"], "name": p.get("name") or "Player", "crest": None,
                 "meta": {"team_id": p.get("team_id"), "position_group": p.get("position_group")}}
            )
    return [{**r, "user_id": user_id} for r in rows]


def _list(user_id: str) -> list[dict[str, Any]]:
    resp = supabase.table("follows").select(_COLUMNS).eq("user_id", user_id).order("created_at").execute()
    return cast(list[dict[str, Any]], resp.data or [])


def _seed_once(user: dict[str, Any]) -> None:
    """Copy sign-up favourites into follows the first time this user is seen."""
    user_id = user["id"]
    seeded = supabase.table("follow_seeds").select("user_id").eq("user_id", user_id).limit(1).execute()
    if seeded.data:
        return
    favorites = (user.get("user_metadata") or {}).get("favorites")
    rows = seed_rows(user_id, favorites)
    if not rows:
        return  # nothing chosen yet (e.g. profile not completed): try again next time
    supabase.table("follows").upsert(rows, on_conflict="user_id,entity_type,entity_id", ignore_duplicates=True).execute()
    supabase.table("follow_seeds").upsert({"user_id": user_id}, on_conflict="user_id").execute()


def _db_error(exc: Exception) -> HTTPException:
    logger.error("Follows error: %s", exc, exc_info=True)
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Following isn't available right now. Please try again in a moment.",
    )


@router.get("/", status_code=status.HTTP_200_OK)
async def list_follows(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Everything the user follows, oldest first. Sign-up favourites are added on first call."""
    try:
        await run_in_threadpool(_seed_once, current_user)
        follows = await run_in_threadpool(_list, current_user["id"])
    except Exception as exc:
        raise _db_error(exc) from exc
    return {"follows": follows}


@router.post("/", status_code=status.HTTP_201_CREATED)
async def follow(body: FollowIn, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    user_id = current_user["id"]
    try:
        existing = await run_in_threadpool(_list, user_id)
        if len(existing) >= MAX_FOLLOWS and not any(
            f["entity_type"] == body.entity_type and f["entity_id"] == body.entity_id for f in existing
        ):
            raise HTTPException(status.HTTP_409_CONFLICT, f"You can follow up to {MAX_FOLLOWS} teams and players.")
        row = {**body.model_dump(), "user_id": user_id}
        resp = await run_in_threadpool(
            lambda: supabase.table("follows").upsert(row, on_conflict="user_id,entity_type,entity_id").execute()
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise _db_error(exc) from exc
    saved = (resp.data or [row])[0]
    return {k: saved.get(k) for k in ("entity_type", "entity_id", "name", "crest", "meta", "created_at")}


@router.delete("/{entity_type}/{entity_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unfollow(
    entity_type: EntityType,
    entity_id: int = Path(..., ge=1),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> None:
    try:
        await run_in_threadpool(
            lambda: supabase.table("follows")
            .delete()
            .eq("user_id", current_user["id"])
            .eq("entity_type", entity_type)
            .eq("entity_id", entity_id)
            .execute()
        )
    except Exception as exc:
        raise _db_error(exc) from exc
