"""Pure helpers that turn raw Supabase rows into admin dashboard figures.

Kept free of I/O so they can be unit-tested without a database.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from app.services.profiles import avatar_url, role


def parse_ts(value: Any) -> datetime | None:
    """Accept datetimes or ISO strings (Supabase returns both)."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def user_row(user: dict[str, Any], prediction_count: int) -> dict[str, Any]:
    meta = user.get("user_metadata") or {}
    app_meta = user.get("app_metadata") or {}
    created = parse_ts(user.get("created_at"))
    last_sign_in = parse_ts(user.get("last_sign_in_at"))
    return {
        "id": user.get("id"),
        "email": user.get("email"),
        "full_name": meta.get("full_name") or meta.get("fullName") or meta.get("name"),
        "avatar_url": avatar_url(user),
        "is_admin": bool(app_meta.get("is_admin") or app_meta.get("role") == "admin"),
        "role": role(user),
        "provider": app_meta.get("provider"),
        "created_at": created.isoformat() if created else None,
        "last_sign_in_at": last_sign_in.isoformat() if last_sign_in else None,
        "prediction_count": prediction_count,
    }


def build_overview(users: list[dict[str, Any]], now: datetime) -> dict[str, Any]:
    """User KPIs. Prediction counts come from the database (admin_prediction_summary)."""
    week_ago = now - timedelta(days=7)
    user_created = [parse_ts(u.get("created_at")) for u in users]
    user_signins = [parse_ts(u.get("last_sign_in_at")) for u in users]

    return {
        "users": {
            "total": len(users),
            "new_7d": sum(1 for ts in user_created if ts and ts >= week_ago),
            "active_7d": sum(1 for ts in user_signins if ts and ts >= week_ago),
            "admins": sum(1 for u in users if user_row(u, 0)["is_admin"]),
        },
    }
