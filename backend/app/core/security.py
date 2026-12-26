from __future__ import annotations

import hashlib
import logging
import threading
import time
from typing import Any, cast

import httpx
import jwt

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase_auth.errors import AuthRetryableError

from app.core.retry_reads import DROPPED
from app.database import supabase
from app.services import account_list

logger = logging.getLogger(__name__)

security = HTTPBearer(auto_error=False)
_user_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_MAX_CACHED_TOKENS = 256
_CACHE_TTL_SECONDS = 60


class _Check:
    """One question to Supabase, shared by all requests that arrive with the same token until it is answered."""

    def __init__(self) -> None:
        self.done = threading.Event()
        self.user: dict[str, Any] | None = None
        self.refused = False  # no user and not refused: Supabase couldn't say


_checks: dict[str, _Check] = {}  # those running now
_lock = threading.Lock()  # for both dicts; never held while asking Supabase


def _cache_key(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _cached_user(key: str) -> dict[str, Any] | None:
    cached = _user_cache.get(key)
    if cached is None:
        return None

    expires_at, user = cached
    if expires_at <= time.time():
        _user_cache.pop(key, None)
        return None
    return user


def _expires_at(token: str) -> float:
    claims = jwt.decode(token, options={"verify_signature": False, "verify_exp": False})
    now = time.time()
    return min(float(claims.get("exp", now + _CACHE_TTL_SECONDS)), now + _CACHE_TTL_SECONDS)


def _cache_user(key: str, expires_at: float, user: dict[str, Any]) -> None:
    if len(_user_cache) >= _MAX_CACHED_TOKENS:
        oldest_token = min(_user_cache, key=lambda key: _user_cache[key][0])
        _user_cache.pop(oldest_token, None)

    _user_cache[key] = (expires_at, user)


def forget_user(user_id: str) -> None:
    """Drop cached identities of a user, so the next request sees their changes (or deletion). And the admin pages' user list."""
    account_list.forget()
    with _lock:
        for key in [k for k, (_, u) in _user_cache.items() if u.get("id") == user_id]:
            _user_cache.pop(key, None)
        # A check that is running may bring the old identity, and we don't know whose it is: nobody else joins it, and
        # its answer isn't cached.
        _checks.clear()


def _no_answer(exc: Exception) -> bool:
    """Whether Supabase couldn't say if the token is valid: not reached, too slow, too busy or a server error."""
    if isinstance(exc, (httpx.RequestError, AuthRetryableError)):
        return True
    # The library raises its own errors while handling httpx's, and doesn't always keep the status.
    refusal = exc.__context__
    return isinstance(refusal, httpx.HTTPStatusError) and (refusal.response.status_code >= 500 or refusal.response.status_code == 429)


def _ask_supabase(token: str) -> dict[str, Any]:
    # Supabase remains the source of truth. Subsequent API calls use the
    # validated identity for a short bounded window, avoiding a remote auth
    # round trip on every protected request while retaining revalidation.
    try:
        user_response = supabase.auth.get_user(token)
    except Exception as exc:
        if not _no_answer(exc) or isinstance(exc, DROPPED):  # a dropped connection was already tried twice (retry_reads)
            raise
        logger.warning("Sign-in check got no answer (%s: %s), trying once more", type(exc).__name__, exc)
        user_response = supabase.auth.get_user(token)
    user = getattr(user_response, "user", None)

    if user is None:
        raise ValueError("No user returned from Supabase")

    return cast(dict[str, Any], user.model_dump() if hasattr(user, "model_dump") else user.__dict__)


def _run(check: _Check, key: str, token: str) -> None:
    """Ask Supabase and give the answer to everyone waiting for this check. Only a good answer is cached."""
    try:
        user = _ask_supabase(token)
        expires_at = _expires_at(token)
        check.user = user
    except Exception as exc:
        check.refused = not _no_answer(exc)
        if not check.refused:
            logger.warning("Sign-in check failed (%s: %s)", type(exc).__name__, exc)
    finally:
        with _lock:
            if _checks.get(key) is check:  # not if forget_user ran in the meantime
                del _checks[key]
                if check.user is not None:
                    _cache_user(key, expires_at, check.user)
        check.done.set()


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
) -> dict[str, Any]:
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication credentials",
        )

    token = credentials.credentials
    key = _cache_key(token)
    with _lock:
        cached = _cached_user(key)
        if cached is not None:
            return cached
        check = _checks.get(key)
        mine = check is None
        if check is None:
            check = _checks[key] = _Check()

    if mine:
        _run(check, key, token)
    else:
        check.done.wait()

    if check.user is not None:
        return check.user
    if check.refused:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication credentials",
        )
    # Not a 401: the browser would try to renew a session that may be fine.
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="We couldn't check your sign-in right now. Please try again in a moment.",
    )
