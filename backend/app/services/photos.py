"""Profile photos without the user id in their link.

The browser uploads to avatars/<user id>/ (storage policies allow it nothing else). This backend copies
the upload to avatars/shown/<a name nobody can guess> and shows that copy. Only the backend can write
there. Which copy is shown is kept in app_metadata["photo"], which users can't change:

    file  the copy that is shown
    from  the upload it was copied from; a different upload in user_metadata still has to be copied
    at    when that was; the upload is deleted KEEP_UPLOAD later, and `from` and `at` with it
    old   copies it replaced, deleted by the next run

A run every hour copies uploads that weren't yet (all those from before this existed), a few at a time.
Nothing is deleted before the new link is saved and opens, and an upload that couldn't be copied
stays in use. It can stop at any point: the next run carries on from what is saved in the account.

Synchronous Supabase calls: use through run_in_threadpool.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import os
import threading
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from starlette.concurrency import run_in_threadpool

from app.core.demo import demo_mode
from app.core.security import forget_user
from app.database import supabase
from app.services import comments, jobs, league, profiles, roles

logger = logging.getLogger(__name__)

KEEP_UPLOAD = timedelta(days=7)  # until then, going back to the version before this needs no repair
BATCH = 10
BATCH_PAUSE_SECONDS = 30
INTERVAL_SECONDS = 3600
START_DELAY_SECONDS = 120  # after a deploy, the previous version has stopped by then

# One change to anyone's photo at a time: a save, a removal and the hourly run never overlap.
lock = threading.RLock()


class NoUpload(profiles.ProfileError):
    """The link points to a file that isn't there."""


def _bucket() -> Any:
    return supabase.storage.from_(profiles.AVATAR_BUCKET)


def _upload_name(user: dict[str, Any]) -> str | None:
    """The user's upload as "<file>?v=<time>", if there is one."""
    link = profiles.uploaded_photo(user)
    return link.removeprefix(profiles.avatar_prefix(str(user["id"]))) if link else None


def _copy_name(user_id: str, upload: str) -> str:
    """The same upload always gets the same name, so a run that was stopped leaves no second copy behind."""
    return profiles.SHOWN_FOLDER + hmac.new(supabase.supabase_key.encode(), f"{user_id}/{upload}".encode(), hashlib.sha256).hexdigest()[:40]


def _opens(file: str) -> bool:
    """Whether the public link shows an image."""
    resp = httpx.get(profiles.photo_link(file), timeout=15)
    return resp.status_code == 200 and resp.headers.get("content-type", "").startswith("image/")


def to_copy(user: dict[str, Any]) -> bool:
    upload = _upload_name(user)
    return upload is not None and upload != profiles.shown_photo(user).get("from")


def _save(user: dict[str, Any], link: str | None, photo: dict[str, Any] | None) -> dict[str, Any]:
    """Both in one request; None deletes a key. Returns the user as saved."""
    changes = {"user_metadata": {"custom_avatar_url": link}, "app_metadata": {"photo": photo}}
    supabase.auth.admin.update_user_by_id(user["id"], changes)
    return {**user, **{key: {**(user.get(key) or {}), **values} for key, values in changes.items()}}


def _publish(user: dict[str, Any]) -> dict[str, Any]:
    """Copy the user's upload, check that the copy opens, then show it. Deletes nothing."""
    uid, upload, before = user["id"], _upload_name(user), profiles.shown_photo(user)
    source = upload.split("?")[0]
    if source not in {f["name"] for f in _bucket().list(uid, {"search": source}) or []}:
        raise NoUpload("We couldn't find the uploaded photo. Please try again.")
    file = _copy_name(uid, upload)
    failure = None
    try:
        _bucket().copy(f"{uid}/{source}", file)
    except Exception as exc:  # also when a stopped run had already made this copy
        failure = exc
    if not _opens(file):
        raise failure or RuntimeError("the copied photo doesn't open")
    old = [f for f in (before.get("file"), *before.get("old", [])) if f and f != file]
    photo = {"file": file, "from": upload, "at": datetime.now(timezone.utc).isoformat(), "old": old}
    return _save(user, profiles.uploaded_photo(user), photo)


def set_photo(user_id: str, link: str) -> dict[str, Any]:
    """Show a new upload. If anything fails, the photo shown until now stays."""
    with lock:
        user = roles.account(user_id) or {}
        user = {**user, "user_metadata": {**(user.get("user_metadata") or {}), "custom_avatar_url": link}}
        return _publish(user) if to_copy(user) else user


def remove_photo(user_id: str) -> dict[str, Any]:
    with lock:
        user = roles.account(user_id) or {}
        remove_files(user)
        return _save(user, None, None)


def remove_files(user: dict[str, Any]) -> None:
    """Everything stored for this user: their folder, the copy shown, those it replaced and one a stopped run left."""
    uid, photo, upload = user["id"], profiles.shown_photo(user), _upload_name(user)
    files = [f"{uid}/{f['name']}" for f in _bucket().list(uid) or []]
    files += [f for f in (photo.get("file"), *photo.get("old", [])) if f]
    if to_copy(user):
        files.append(_copy_name(uid, upload))
    if files:
        _bucket().remove(files)


# -- the hourly run --------------------------------------------------------------------------
def copy_upload(user_id: str) -> None:
    """Give one user's photo its new link, in their account and on their comments."""
    with lock:
        user = roles.account(user_id)  # as it is now: they may have changed it since the run began
        if user is None:
            return
        if to_copy(user):
            user = _publish(user)
            forget_user(user_id)
            league.forget_names()
        comments.update_photo(user_id, profiles.avatar_url(user))


def _tidy_due(user: dict[str, Any], now: datetime) -> tuple[bool, bool]:
    """(replaced copies to delete, upload to delete)"""
    photo = profiles.shown_photo(user)
    if not photo or to_copy(user):
        return False, False
    return bool(photo.get("old")), bool(photo.get("at")) and datetime.fromisoformat(photo["at"]) <= now - KEEP_UPLOAD


def tidy(user_id: str, now: datetime) -> None:
    """Delete one user's replaced copies, and their upload once it is old enough."""
    with lock:
        user = roles.account(user_id)
        replaced, upload = _tidy_due(user, now) if user else (False, False)
        photo = profiles.shown_photo(user or {})
        files = list(photo["old"]) if replaced else []
        if upload:
            uploads = _bucket().list(user_id) or []
            if any(f.get("updated_at") and datetime.fromisoformat(f["updated_at"]) > now - timedelta(hours=1) for f in uploads):
                upload = False  # they are saving a new photo right now
            else:
                files += [f"{user_id}/{f['name']}" for f in uploads]
        if not replaced and not upload:
            return
        comments.update_photo(user_id, profiles.avatar_url(user))  # nothing may show a file that is about to go
        if not _opens(photo["file"]):
            raise RuntimeError("the photo shown doesn't open, so nothing was deleted")
        if files:
            _bucket().remove(files)
        if upload:
            _save(user, None, {"file": photo["file"]})
        else:
            _save(user, profiles.uploaded_photo(user), {**photo, "old": []})
        forget_user(user_id)


class Progress:
    def __init__(self, users: list[dict[str, Any]], now: datetime) -> None:
        self.photos = sum(1 for u in users if profiles.custom_avatar(u))
        self.waiting = {u["id"] for u in users if to_copy(u)}
        self.tidying = [u["id"] for u in users if any(_tidy_due(u, now))]
        self.steps = self.missing = self.failed = 0

    def status(self, finished: bool) -> tuple[str, str]:
        """(state, detail) for the admin dashboard."""
        detail = f"{self.photos - len(self.waiting)} of {self.photos} photos have the new link"
        if self.missing:
            detail += f"; {self.missing} can't get one, their file is gone"
        if self.failed:
            detail += f"; {self.failed} failed and will be tried again, see the server log"
        return jobs.steps_state(self.steps, self.failed), detail if finished else f"Running: {detail}"


async def run_once(now: datetime | None = None, pause: float = BATCH_PAUSE_SECONDS) -> Progress:
    from app.routers.admin import _list_all_users

    now = now or datetime.now(timezone.utc)
    progress = Progress(await run_in_threadpool(_list_all_users), now)
    old_links = await run_in_threadpool(comments.authors_with_upload_links)
    steps = [(copy_upload, uid) for uid in sorted(progress.waiting | old_links)]
    steps += [(lambda uid: tidy(uid, now), uid) for uid in progress.tidying]
    for i, (step, uid) in enumerate(steps):
        if i and i % BATCH == 0:
            state, detail = progress.status(finished=False)
            logger.info("Photo links: %s", detail)
            await run_in_threadpool(jobs.record, jobs.PHOTOS, state, detail)
            await asyncio.sleep(pause)
        progress.steps += 1
        try:
            await run_in_threadpool(step, uid)
            progress.waiting.discard(uid)
        except NoUpload:
            progress.missing += 1
        except Exception as exc:  # the photo they had stays; the next run tries again
            progress.failed += 1
            logger.warning("Photo links: failed for user %s: %r", uid, exc)
    return progress


async def photo_links_loop() -> None:
    await asyncio.sleep(START_DELAY_SECONDS)
    while True:
        try:
            state, detail = (await run_once()).status(finished=True)
        except Exception as exc:  # never let the background task die
            state, detail = "failed", f"Run crashed ({type(exc).__name__})"
            logger.warning("Photo links run crashed: %r", exc)
        logger.info("Photo links: %s", detail)
        await run_in_threadpool(jobs.record, jobs.PHOTOS, state, detail)
        await asyncio.sleep(INTERVAL_SECONDS)


def photo_links_enabled() -> bool:
    return not demo_mode() and os.getenv("PHOTO_LINKS", "1").lower() not in ("0", "false", "no")
