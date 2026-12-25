"""Photo links without the user id: the copy other people see, the hourly run that gives existing
photos one, what happens when a step fails, and cleaning up."""

import asyncio
import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from supabase_auth.errors import AuthApiError

from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.services import comments, league, photos, profiles, roles
from tests.fake_supabase import FakeSupabase

PROJECT = "https://proj.supabase.co"
PUBLIC = f"{PROJECT}/storage/v1/object/public/avatars/"
ANA, BEN = (f"{c * 8}-0000-4000-8000-00000000000{n}" for n, c in enumerate("ab"))
GOOGLE = "https://lh3.googleusercontent.com/a/photo"
LATER = timedelta(days=8)


def upload(uid, version=1):
    return f"{PUBLIC}{uid}/avatar.webp?v={version}"


class Project(FakeSupabase):
    """Accounts and stored files that really change. `break_at(step)` makes that call fail, `log` lists the calls."""

    def __init__(self):
        super().__init__()
        self.supabase_url, self.supabase_key = PROJECT, "service-key"
        self.users, self.files, self.log, self.broken = {}, {}, [], set()
        self.changed_at = "2026-01-01T00:00:00.000Z"
        self.auth = SimpleNamespace(admin=SimpleNamespace(
            list_users=lambda page, per_page: [SimpleNamespace(model_dump=lambda u=u: u) for u in self.users.values()] if page == 1 else [],
            get_user_by_id=self.get_user, update_user_by_id=self.save, delete_user=lambda uid: self.users.pop(uid)))  # fmt: skip
        self.storage = SimpleNamespace(from_=lambda bucket: SimpleNamespace(list=self.list, copy=self.copy, remove=self.remove))

    def add(self, uid, version=1, providers=()):
        self.users[uid] = {"id": uid, "email": "x@x.io", "app_metadata": {"providers": list(providers)},
                           "user_metadata": {"full_name": "Fan", "avatar_url": GOOGLE, "custom_avatar_url": upload(uid, version)}}  # fmt: skip
        self.files[f"{uid}/avatar.webp"] = f"{uid} photo {version}"
        rows = self.tables.setdefault("match_comments", [])
        rows.append({"id": len(rows) + 1, "user_id": uid, "author_avatar": upload(uid, version)})

    def step(self, name):
        if name in self.broken:
            raise RuntimeError(f"{name} failed")
        self.log.append(name)

    def get_user(self, uid):
        self.step("account")
        if uid not in self.users:
            raise AuthApiError("User not found", 404, "user_not_found")
        return SimpleNamespace(user=SimpleNamespace(model_dump=lambda: self.users[uid]))

    def save(self, uid, attrs):
        self.step("save")
        user = dict(self.users[uid])
        for key, values in attrs.items():
            user[key] = {k: v for k, v in {**user[key], **values}.items() if v is not None}
        self.users[uid] = user

    def list(self, folder, options=None):
        search = (options or {}).get("search", "")
        return [{"name": f.split("/")[1], "updated_at": self.changed_at} for f in self.files if f.startswith(f"{folder}/") and search in f]

    def copy(self, source, target):
        self.step("copy")
        if target in self.files:
            raise RuntimeError("The resource already exists")
        self.files[target] = self.files[source]

    def remove(self, paths):
        self.step("remove")
        for path in paths:
            self.files.pop(path, None)

    # -- what people see
    def link(self, uid):
        return profiles.avatar_url(self.users[uid])

    def seen(self, uid):
        """What the profile's and the comments' links show now."""
        links = [self.link(uid), *(r["author_avatar"] for r in self.tables["match_comments"] if r["user_id"] == uid)]
        return [self.files.get(link.removeprefix(PUBLIC).split("?")[0]) for link in links]

    def shown(self):
        return [f for f in self.files if f.startswith("shown/")]


@pytest.fixture
def db(monkeypatch):
    fake = Project()
    for module in (profiles, league, comments, admin_router, photos, roles):
        monkeypatch.setattr(module, "supabase", fake)
    monkeypatch.setattr(photos, "_opens", lambda file: "open" not in fake.broken and file in fake.files)
    update_photo = comments.update_photo

    def recorded(*args):
        fake.step("comments")
        update_photo(*args)

    monkeypatch.setattr(comments, "update_photo", recorded)
    yield fake
    app.dependency_overrides.clear()


def run(now=None):
    return asyncio.run(photos.run_once(now, pause=0))


def status(progress):
    return progress.status(finished=True)


def client(db, uid):
    app.dependency_overrides[get_current_user] = lambda: db.users[uid]
    return TestClient(app)


# -- the hourly run ------------------------------------------------------------------------
def test_an_existing_photo_gets_a_link_without_the_user_id(db, monkeypatch):
    db.add(ANA)
    forgotten = []
    monkeypatch.setattr(photos, "forget_user", forgotten.append)
    monkeypatch.setattr(league, "forget_names", lambda: forgotten.append("leaderboard"))
    assert status(run()) == ("ok", "1 of 1 photos have the new link")
    (comment,) = db.tables["match_comments"]
    assert comment["author_avatar"] == db.link(ANA) == PUBLIC + db.shown()[0]
    assert ANA not in db.link(ANA) and ANA[:8] not in db.link(ANA)
    assert db.seen(ANA) == [f"{ANA} photo 1"] * 2
    assert db.log == ["account", "copy", "save", "comments"]  # nothing deleted
    assert forgotten == [ANA, "leaderboard"]  # their next comment and the leaderboard get the new link
    assert f"{ANA}/avatar.webp" in db.files  # the upload is kept for a week


@pytest.mark.parametrize("step", ["account", "copy", "open", "save", "comments"])
def test_if_a_step_fails_the_photo_still_shows_and_the_next_run_finishes(db, step):
    db.add(ANA)
    db.add(BEN)
    db.broken = {step}
    progress = run()
    assert progress.status(finished=True)[0] == "failed" and "2 failed and will be tried again" in status(progress)[1]
    assert db.seen(ANA) == [f"{ANA} photo 1"] * 2 and "remove" not in db.log
    db.broken = set()
    assert status(run()) == ("ok", "2 of 2 photos have the new link")
    assert db.seen(ANA) == [f"{ANA} photo 1"] * 2 and db.tables["match_comments"][0]["author_avatar"] == db.link(ANA)
    assert len(db.shown()) == 2  # no second copy


def test_one_failure_does_not_stop_the_others(db, caplog):
    db.add(ANA)
    db.add(BEN)
    copy = db.copy
    db.storage = SimpleNamespace(from_=lambda b: SimpleNamespace(list=db.list, remove=db.remove, copy=lambda a, b: copy(a, b) if ANA not in a else 1 / 0))
    assert status(run()) == ("degraded", "1 of 2 photos have the new link; 1 failed and will be tried again, see the server log")
    assert f"failed for user {ANA}: ZeroDivisionError" in caplog.text


def test_no_photo_is_handled_twice(db):
    db.add(ANA)
    run()
    db.log = []
    assert status(run()) == ("ok", "1 of 1 photos have the new link")
    assert db.log == []


def test_batches_report_their_progress(db, monkeypatch):
    for n in range(25):
        db.add(f"{n:08d}-0000-4000-8000-000000000000")
    reports = []
    monkeypatch.setattr(photos.jobs, "record", lambda job, state, detail: reports.append((job, state, detail)))
    run()
    assert reports == [("photo_links", "ok", f"Running: {n} of 25 photos have the new link") for n in (10, 20)]


def test_a_link_whose_file_is_gone_is_counted_not_retried_as_a_failure(db):
    db.add(ANA)
    db.files.clear()
    assert status(run()) == ("ok", "0 of 1 photos have the new link; 1 can't get one, their file is gone")
    assert db.link(ANA) == upload(ANA)


def test_accounts_without_an_upload_or_already_deleted_are_left_alone(db):
    db.add(ANA, providers=["google"])
    db.users[ANA]["user_metadata"].pop("custom_avatar_url")
    db.tables["match_comments"][0]["author_avatar"] = GOOGLE
    run()
    assert db.log == [] and db.link(ANA) == GOOGLE
    photos.copy_upload(BEN)  # deleted since the run began
    assert db.log == ["account"]


def test_comments_still_on_an_upload_link_are_corrected(db):
    db.add(ANA, providers=["google"])
    db.users[ANA]["user_metadata"].pop("custom_avatar_url")  # removed, but the comments couldn't be updated then
    run()
    assert db.tables["match_comments"][0]["author_avatar"] == GOOGLE


# -- deleting the upload -------------------------------------------------------------------
def test_the_upload_is_deleted_after_a_week(db):
    db.add(ANA)
    run()
    link, now = db.link(ANA), datetime.now(timezone.utc)
    run(now + timedelta(days=6, hours=23))
    assert f"{ANA}/avatar.webp" in db.files
    db.log = []
    run(now + LATER)
    assert db.log == ["account", "comments", "remove", "save"]
    assert list(db.files) == db.shown() and db.link(ANA) == link and db.seen(ANA) == [f"{ANA} photo 1"] * 2
    assert db.users[ANA]["app_metadata"]["photo"] == {"file": db.shown()[0]} and "custom_avatar_url" not in db.users[ANA]["user_metadata"]
    db.log = []
    run(now + 2 * LATER)
    assert db.log == []  # done for good


@pytest.mark.parametrize("step", ["comments", "open", "remove"])
def test_nothing_is_deleted_unless_the_new_link_works_everywhere(db, step):
    db.add(ANA)
    run()
    db.broken = {step}
    assert run(datetime.now(timezone.utc) + LATER).failed == 1
    assert f"{ANA}/avatar.webp" in db.files and len(db.shown()) == 1


def test_a_cleanup_stopped_after_deleting_is_finished_by_the_next_run(db):
    db.add(ANA)
    run()
    later = datetime.now(timezone.utc) + LATER
    db.broken = {"save"}
    assert run(later).failed == 1 and db.seen(ANA) == [f"{ANA} photo 1"] * 2
    db.broken = set()
    assert run(later).failed == 0 and db.users[ANA]["app_metadata"]["photo"] == {"file": db.shown()[0]}


def test_an_upload_being_saved_right_now_is_not_deleted(db):
    db.add(ANA)
    run()
    later = datetime.now(timezone.utc) + LATER
    db.changed_at = (later - timedelta(minutes=1)).isoformat().replace("+00:00", "Z")
    run(later)
    assert f"{ANA}/avatar.webp" in db.files
    run(later + timedelta(hours=2))
    assert f"{ANA}/avatar.webp" not in db.files


# -- saving a new photo --------------------------------------------------------------------
def save_new(db, uid, version):
    db.files[f"{uid}/avatar.webp"] = f"{uid} photo {version}"  # the browser's upload replaces the file
    return client(db, uid).patch("/api/v1/profile/", json={"custom_avatar_url": upload(uid, version)})


def test_a_new_photo_gets_a_new_link_at_once_and_the_replaced_one_goes_later(db):
    db.add(ANA)
    run()
    first = db.shown()[0]
    resp = save_new(db, ANA, 2)
    assert resp.status_code == 200 and resp.json()["avatar_url"] == resp.json()["custom_avatar_url"] == db.link(ANA)
    assert ANA not in resp.text and db.link(ANA) != PUBLIC + first
    assert db.seen(ANA) == [f"{ANA} photo 2"] * 2
    assert run().failed == 0
    assert first not in db.files and db.seen(ANA) == [f"{ANA} photo 2"] * 2


def test_a_photo_saved_during_the_run_wins(db):
    """The run made its list before the user saved: it looks again and has nothing left to do."""
    db.add(ANA)
    listed = db.auth.admin.list_users

    def list_then_save(page, per_page):
        users = listed(page, per_page)
        if page == 1:
            assert save_new(db, ANA, 2).status_code == 200
        return users

    db.auth.admin.list_users = list_then_save
    assert status(run()) == ("ok", "1 of 1 photos have the new link")
    assert db.seen(ANA) == [f"{ANA} photo 2"] * 2 and len(db.shown()) == 1


def test_a_photo_saved_while_that_same_photo_is_copied_wins(db):
    db.add(ANA)
    copy, saving = db.copy, []

    def copy_while_they_save(source, target):
        copy(source, target)
        if not saving:
            saving.append(threading.Thread(target=save_new, args=(db, ANA, 2)))
            saving[0].start()
            saving[0].join(0.3)  # it has to wait for this copy to be finished

    db.copy = copy_while_they_save
    db.storage = SimpleNamespace(from_=lambda b: SimpleNamespace(list=db.list, remove=db.remove, copy=db.copy))
    run()
    saving[0].join(5)
    run()
    assert db.seen(ANA) == [f"{ANA} photo 2"] * 2 and len(db.shown()) == 1


def test_an_upload_not_saved_yet_is_picked_up_when_it_is(db):
    db.add(ANA)
    db.files[f"{ANA}/avatar.webp"] = f"{ANA} photo 2"  # uploaded, the save is on its way
    run()
    assert save_new(db, ANA, 2).status_code == 200
    assert db.seen(ANA) == [f"{ANA} photo 2"] * 2


def test_a_photo_saved_through_the_previous_version_is_copied(db):
    """While a deploy is running, the old backend saves only the link of the upload."""
    db.add(ANA)
    run()
    db.files[f"{ANA}/avatar.webp"] = f"{ANA} photo 2"
    db.users[ANA]["user_metadata"]["custom_avatar_url"] = upload(ANA, 2)
    run()
    assert db.seen(ANA) == [f"{ANA} photo 2"] * 2


@pytest.mark.parametrize("step", ["account", "copy", "open", "save"])
def test_if_a_new_photo_cannot_be_saved_the_one_shown_stays(db, step):
    db.add(ANA)
    run()
    before = db.users[ANA]
    db.broken = {step}
    assert save_new(db, ANA, 2).status_code == 503
    assert db.users[ANA] == before and db.seen(ANA) == [f"{ANA} photo 1"] * 2


def test_a_replaced_photo_stays_until_the_comments_show_the_new_one(db, monkeypatch):
    db.add(ANA)
    run()
    monkeypatch.setattr(comments, "update_author", lambda *a: 1 / 0)
    assert save_new(db, ANA, 2).status_code == 200
    db.broken = {"comments"}
    assert run().failed == 1 and db.seen(ANA) == [f"{ANA} photo 2", f"{ANA} photo 1"]
    db.broken = set()
    run()
    assert db.seen(ANA) == [f"{ANA} photo 2"] * 2 and len(db.shown()) == 1


def test_a_link_to_a_file_that_was_not_uploaded_is_refused(db):
    db.add(ANA)
    resp = client(db, ANA).patch("/api/v1/profile/", json={"custom_avatar_url": f"{PUBLIC}{ANA}/other.webp"})
    assert resp.status_code == 422 and resp.json()["detail"] == "We couldn't find the uploaded photo. Please try again."


# -- removing ------------------------------------------------------------------------------
@pytest.mark.parametrize("how", ["not copied yet", "copied", "replaced", "stopped after the copy"])
@pytest.mark.parametrize("account", [False, True])
def test_removing_the_photo_or_account_deletes_every_file_of_theirs_only(db, how, account):
    db.add(ANA)
    db.add(BEN)
    signed_in = db.users[ANA]  # as kept for a minute: from before any of this
    if how == "stopped after the copy":
        db.broken = {"save"}
    if how != "not copied yet":
        run()
    db.broken = set()
    if how == "replaced":
        save_new(db, ANA, 2)
    bens = {f: v for f, v in db.files.items() if v.startswith(BEN)}
    ana = client(db, ANA)
    app.dependency_overrides[get_current_user] = lambda: signed_in
    if account:
        assert ana.request("DELETE", "/api/v1/profile/", json={"confirm": "DELETE"}).status_code == 200
        assert ANA not in db.users
    else:
        assert ana.delete("/api/v1/profile/avatar").json()["custom_avatar_url"] is None
        assert "photo" not in db.users[ANA]["app_metadata"] and "custom_avatar_url" not in db.users[ANA]["user_metadata"]
    assert db.files == bens
    run()
    assert not any(v.startswith(ANA) for v in db.files.values())  # and nothing brings it back


# -- links and names -----------------------------------------------------------------------
def test_users_cannot_point_to_a_copy_themselves(db):
    """user_metadata is theirs to change: a link to someone's copy there is ignored, and refused by the form."""
    db.add(ANA)
    db.add(BEN)
    run()
    theirs = db.link(ANA)
    ben = {"id": BEN, "user_metadata": {"custom_avatar_url": theirs, "photo": {"file": db.shown()[0]}}, "app_metadata": {}}
    assert profiles.custom_avatar(ben) is None
    assert client(db, BEN).patch("/api/v1/profile/", json={"custom_avatar_url": theirs}).status_code == 422


def test_names_need_the_servers_key(db, monkeypatch):
    name = photos._copy_name(ANA, "avatar.webp?v=1")
    assert name == photos._copy_name(ANA, "avatar.webp?v=1") and len(name) == len("shown/") + 40
    assert len({name, photos._copy_name(ANA, "avatar.webp?v=2"), photos._copy_name(BEN, "avatar.webp?v=1")}) == 3
    db.supabase_key = "other"
    assert photos._copy_name(ANA, "avatar.webp?v=1") != name


@pytest.mark.parametrize("code, kind, opens", [(200, "image/webp", True), (400, "application/json", False), (200, "text/html", False)])
def test_the_public_link_must_show_an_image(monkeypatch, code, kind, opens):
    asked = []
    monkeypatch.setattr(profiles, "supabase", SimpleNamespace(supabase_url=PROJECT))
    monkeypatch.setattr(httpx, "get", lambda url, timeout: asked.append(url) or httpx.Response(code, headers={"content-type": kind}))
    assert photos._opens("shown/abc") is opens and asked == [f"{PUBLIC}shown/abc"]


def test_the_run_can_be_paused(monkeypatch):
    for value, on in [("1", True), ("0", False), ("false", False)]:
        monkeypatch.setenv("PHOTO_LINKS", value)
        assert photos.photo_links_enabled() is on
