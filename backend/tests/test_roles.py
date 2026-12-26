"""Roles: who is a moderator, making and removing one, and what a moderator may and may not do."""

from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from supabase_auth.errors import AuthApiError

from app.core import security
from app.core.security import get_current_user
from app.main import app
from app.routers import admin as admin_router
from app.services import profiles, roles
from tests.test_comments import ANA, BEN, CAM, DEV, REPORTED, URL, as_user, db, flag, hide, ids, like, listed, post  # noqa: F401 (db is a fixture)

ADMIN_ID, OTHER_ADMIN_ID, FAN_ID, MOD_ID, LEGACY_ID = (f"00000000-0000-4000-8000-00000000000{n}" for n in range(1, 6))
GOOGLE = {"provider": "google", "providers": ["google"]}


def account(user_id, name, **app_metadata):
    return {"id": user_id, "email": f"{name.lower()}@x.io", "user_metadata": {"full_name": name}, "app_metadata": app_metadata}


class Accounts:
    """Supabase Auth's admin API: app_metadata is merged by key, and None deletes a key."""

    def __init__(self):
        people = [
            account(ADMIN_ID, "Ada", role="admin"), account(OTHER_ADMIN_ID, "Otto", role="admin"), account(LEGACY_ID, "Lena", is_admin=True),
            account(FAN_ID, "Fay", **GOOGLE), account(MOD_ID, "Mo", role="moderator", **GOOGLE),
        ]  # fmt: skip
        self.users = {u["id"]: u for u in people}
        self.error = None

    def get_user_by_id(self, user_id):
        if user_id not in self.users:
            raise AuthApiError("User not found", 404, "user_not_found")
        user = self.users[user_id]
        return SimpleNamespace(user=SimpleNamespace(model_dump=lambda: user))

    def update_user_by_id(self, user_id, attributes):
        if self.error:
            raise self.error
        assert set(attributes) == {"app_metadata"}
        merged = {**self.users[user_id]["app_metadata"], **attributes["app_metadata"]}
        self.users[user_id] = {**self.users[user_id], "app_metadata": {k: v for k, v in merged.items() if v is not None}}
        return self.get_user_by_id(user_id)

    def list_users(self, page, per_page):
        return list(self.users.values()) if page == 1 else []


@pytest.fixture
def accounts(db, monkeypatch):
    fake = Accounts()
    db.auth = SimpleNamespace(admin=fake)
    for module in (roles, admin_router):
        monkeypatch.setattr(module, "supabase", db)
    return fake


def url(user_id):
    return f"/api/v1/admin/users/{user_id}/moderator"


def change(accounts, method, user_id, by=ADMIN_ID):
    return as_user(accounts.users[by]).request(method, url(user_id))


def log(db):
    return [(e["action"], e["actor_id"], e["target_user_id"]) for e in db.tables.get("moderation_log", [])]


# -- who is what ---------------------------------------------------------------------------
@pytest.mark.parametrize("app_metadata,role", [
    ({"role": "admin"}, "admin"), ({"is_admin": True}, "admin"), ({"is_admin": True, "role": "moderator"}, "admin"),
    ({"role": "moderator"}, "moderator"), ({}, "user"), (None, "user"), ({"role": "Moderator"}, "user"), ({"role": "editor"}, "user"),
])  # fmt: skip
def test_the_role_comes_from_app_metadata(app_metadata, role):
    # user_metadata can be edited by its owner, so it never gives a role.
    user = {"id": "x", "app_metadata": app_metadata, "user_metadata": {"role": "admin", "is_admin": True}}
    assert profiles.role(user) == role and profiles.can_moderate(user) is (role != "user")
    assert as_user(user).get("/api/v1/profile/role").json() == {"role": role, "can_moderate": role != "user", "community": role == "admin"}
    app.dependency_overrides.clear()


def test_broken_app_metadata_never_makes_an_admin():
    for broken in ("admin", ["is_admin"], 1):
        user = {"id": "x", "app_metadata": broken}
        assert profiles.is_admin(user) is False
        assert as_user(user).get("/api/v1/admin/overview").status_code == 403
    app.dependency_overrides.clear()


def test_the_role_needs_sign_in():
    assert TestClient(app).get("/api/v1/profile/role").status_code == 401


# -- making and removing a moderator ---------------------------------------------------------
def test_an_admin_makes_and_removes_a_moderator(accounts, db):
    resp = change(accounts, "PUT", FAN_ID)
    assert (resp.status_code, resp.json()) == (200, {"role": "moderator"})
    assert accounts.users[FAN_ID]["app_metadata"] == {**GOOGLE, "role": "moderator"}  # the rest is kept
    resp = change(accounts, "DELETE", FAN_ID)
    assert (resp.status_code, resp.json()) == (200, {"role": "user"})
    assert accounts.users[FAN_ID]["app_metadata"] == GOOGLE
    assert log(db) == [("make_moderator", ADMIN_ID, FAN_ID), ("remove_moderator", ADMIN_ID, FAN_ID)]
    assert db.loop_calls == 0


def test_the_log_shows_a_role_change(accounts, db):
    change(accounts, "PUT", FAN_ID)
    (entry,) = as_user(accounts.users[ADMIN_ID]).get("/api/v1/admin/moderation-log").json()["entries"]
    assert (entry["action"], entry["actor"]["name"], entry["target"]["name"]) == ("make_moderator", "Ada", "Fay")
    assert entry["external_match_id"] is None and entry["comment_text"] is None


@pytest.mark.parametrize("method,user_id,role", [("PUT", MOD_ID, "moderator"), ("DELETE", FAN_ID, "user")])
def test_no_change_is_not_logged(accounts, db, method, user_id, role):
    before = accounts.users[user_id]
    resp = change(accounts, method, user_id)
    assert (resp.status_code, resp.json(), log(db)) == (200, {"role": role}, []) and accounts.users[user_id] is before


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
@pytest.mark.parametrize("user_id,why", [(ADMIN_ID, "your own role"), (OTHER_ADMIN_ID, "is an admin"), (LEGACY_ID, "is an admin")])
def test_your_own_role_and_admins_are_refused(accounts, db, method, user_id, why):
    before = dict(accounts.users)
    resp = change(accounts, method, user_id)
    assert resp.status_code == 409 and why in resp.json()["detail"]
    assert accounts.users == before and log(db) == []


def test_someone_muted_cant_become_a_moderator(accounts, db):
    db.tables["user_mutes"] = [{"user_id": FAN_ID, "muted_until": "2999-01-01T00:00:00+00:00"}]
    resp = change(accounts, "PUT", FAN_ID)
    assert resp.status_code == 409 and "muted" in resp.json()["detail"]
    assert "role" not in accounts.users[FAN_ID]["app_metadata"] and log(db) == []
    db.tables["user_mutes"][0]["muted_until"] = "2020-01-01T00:00:00+00:00"  # it is over
    assert change(accounts, "PUT", FAN_ID).status_code == 200


def test_an_unknown_account(accounts, db):
    resp = change(accounts, "PUT", "00000000-0000-4000-8000-0000000000ff")
    assert resp.status_code == 404 and log(db) == []
    assert change(accounts, "PUT", "not-an-id").status_code == 422


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_only_admins_change_roles(accounts, db, method):
    assert TestClient(app).request(method, url(FAN_ID)).status_code == 401
    for by in (FAN_ID, MOD_ID):
        assert change(accounts, method, LEGACY_ID if by == FAN_ID else FAN_ID, by=by).status_code == 403
    assert log(db) == []


def test_a_removed_admin_with_an_old_identity_is_refused(accounts, db):
    old = accounts.users[ADMIN_ID]
    accounts.users[ADMIN_ID] = {**old, "app_metadata": {}}
    assert as_user(old).put(url(FAN_ID)).status_code == 403
    del accounts.users[ADMIN_ID]
    assert as_user(old).put(url(FAN_ID)).status_code == 403
    assert "role" not in accounts.users[FAN_ID]["app_metadata"] and log(db) == []


@pytest.mark.parametrize("error,logged", [(AuthApiError("no", 422, "validation_failed"), 0), (httpx.ReadTimeout("slow"), 1)])
def test_a_failed_change(accounts, db, error, logged):
    """Refused: no entry. A lost connection: the change may have been made, so the entry stays."""
    accounts.error = error
    resp = change(accounts, "PUT", FAN_ID)
    assert resp.status_code == 503 and resp.json()["detail"] == "The role couldn't be changed right now. Please try again."
    assert len(log(db)) == logged


def test_a_role_counts_from_the_next_request(accounts, db, monkeypatch):
    """Through the real sign-in check, which remembers an identity for a minute."""
    monkeypatch.setattr(security, "supabase", SimpleNamespace(auth=SimpleNamespace(get_user=lambda token: accounts.get_user_by_id(token.split(".")[-1]))))
    monkeypatch.setattr(security.jwt, "decode", lambda *_, **__: {})
    monkeypatch.setattr(security, "_user_cache", {})
    client = TestClient(app)

    def call(user_id, method, path):
        return client.request(method, path, headers={"Authorization": f"Bearer a.b.{user_id}"})

    assert get_current_user not in app.dependency_overrides
    assert call(FAN_ID, "GET", REPORTED).status_code == 403
    assert call(ADMIN_ID, "PUT", url(FAN_ID)).status_code == 200
    assert call(FAN_ID, "GET", REPORTED).status_code == 200
    assert call(FAN_ID, "GET", "/api/v1/profile/role").json() == {"role": "moderator", "can_moderate": True, "community": False}
    assert call(ADMIN_ID, "DELETE", url(FAN_ID)).status_code == 200
    assert call(FAN_ID, "GET", REPORTED).status_code == 403


def test_the_users_list_has_the_roles(accounts, db):
    users = as_user(accounts.users[ADMIN_ID]).get("/api/v1/admin/users").json()["users"]
    assert {u["full_name"]: (u["role"], u["is_admin"]) for u in users} == {
        "Ada": ("admin", True), "Otto": ("admin", True), "Lena": ("admin", True), "Fay": ("user", False), "Mo": ("moderator", False),
    }  # fmt: skip


# -- what a moderator may do -----------------------------------------------------------------
MOD = {"id": "u7-mmmm", "email": "mo@x.io", "user_metadata": {"full_name": "Mo"}, "app_metadata": {"role": "moderator"}}
ADMIN = {"id": "u9-admin", "email": "admin@x.io", "user_metadata": {}, "app_metadata": {"role": "admin"}}
COMMENTS = "/api/v1/admin/comments"
FOR_MODERATORS = {
    ("GET", REPORTED), ("DELETE", COMMENTS + "/{comment_id}"), ("DELETE", COMMENTS + "/{comment_id}/reports"),
    ("PUT", COMMENTS + "/{comment_id}/mute"), ("GET", "/api/v1/admin/mutes"), ("PATCH", "/api/v1/admin/mutes/{mute_id}"),
    ("DELETE", "/api/v1/admin/mutes/{mute_id}"), ("GET", "/api/v1/admin/profiles/hidden"),
    ("PUT", "/api/v1/admin/profiles/{public_id}/hidden"), ("DELETE", "/api/v1/admin/profiles/{public_id}/hidden"),
}  # fmt: skip


def test_nothing_else_on_the_admin_side_is_for_moderators(db):
    # Those under /admin/community/ are for moderators too: see test_community_moderation.py.
    paths = {(m.upper(), p) for p, methods in app.openapi()["paths"].items() for m in methods if p.startswith("/api/v1/admin/") and "/community/" not in p}
    assert FOR_MODERATORS < paths and len(paths) > 10
    for method, path in (paths - FOR_MODERATORS) | {("GET", "/health/memory")}:
        real = path.replace("{user_id}", FAN_ID).replace("{team_id}", "1")
        assert as_user(MOD).request(method, real, json={} if method == "PUT" and "team" in path else None).status_code == 403, (method, path)


def test_moderators_see_hidden_comments_and_decide(db):
    bad, fine = post(ANA, body="Bad").json()["id"], post(CAM, body="Fine").json()["id"]
    for i in (bad, fine):
        for user in (BEN, DEV, MOD):
            flag(user, i)
    body = listed(MOD)
    assert body["can_moderate"] is True
    assert [(c["id"], c["hidden_reports"]) for c in body["comments"]] == [(fine, 3), (bad, 3)]
    assert ids(as_user(MOD).get(REPORTED).json()["comments"]) == [fine, bad]
    assert as_user(MOD).delete(f"{COMMENTS}/{fine}/reports").status_code == 204
    assert as_user(MOD).delete(f"{COMMENTS}/{bad}").status_code == 204
    assert ids(listed(BEN)["comments"]) == [fine]
    assert log(db) == [("keep_comment", MOD["id"], CAM["id"]), ("remove_comment", MOD["id"], ANA["id"])]


def test_a_moderator_doesnt_learn_about_reports_on_their_own_comments(db):
    own, other = post(MOD, body="Mine").json()["id"], post(ANA, body="Hers").json()["id"]
    answer = as_user(MOD).post(URL, json={"body": "My answer", "reply_to": other}).json()["id"]
    for i in (own, answer, other):
        hide(i)
    assert ids(as_user(MOD).get(REPORTED).json()["comments"]) == [other]
    assert {c["id"]: c["hidden_reports"] for c in listed(MOD)["comments"]} == {own: None, other: 3}
    (reply,) = as_user(MOD).get(f"/api/v1/comments/{other}/replies").json()["replies"]
    assert (reply["id"], reply["hidden_reports"]) == (answer, None)


@pytest.mark.parametrize("path", ["", "/reports"])
@pytest.mark.parametrize("reports", [0, 3])
def test_a_moderator_cant_decide_on_their_own_comment(db, path, reports):
    own = post(MOD).json()["id"]
    if reports:
        hide(own)
    resp = as_user(MOD).delete(f"{COMMENTS}/{own}{path}")
    # The same answer with and without reports: it doesn't give them away.
    assert (resp.status_code, resp.json()["detail"]) == (403, "You can't moderate your own comments. Another moderator or an admin decides.")
    assert len(db.tables["match_comments"]) == 1 and len(db.tables.get("comment_reports", [])) == reports and log(db) == []


def test_an_admin_still_can(db):
    one, two = post(ADMIN, body="1").json()["id"], post(ADMIN, body="2").json()["id"]
    hide(one)
    assert ids(as_user(ADMIN).get(REPORTED).json()["comments"]) == [one]
    assert {c["id"]: c["hidden_reports"] for c in listed(ADMIN)["comments"]} == {one: 3, two: None}
    assert as_user(ADMIN).delete(f"{COMMENTS}/{one}/reports").status_code == 204
    assert as_user(ADMIN).delete(f"{COMMENTS}/{two}").status_code == 204


def test_moderators_never_get_emails_or_user_ids(db):
    people = [ANA, BEN, CAM, DEV, ADMIN]
    first = post(ADMIN, body="From an admin").json()["id"]
    for user in people[:4]:
        i = post(user, body=f"By {user['user_metadata']['full_name']}").json()["id"]
        as_user(user).post(URL, json={"body": "An answer", "reply_to": first})
        like(ADMIN, i)
        flag(ADMIN, i)
    hide(first)
    client = as_user(MOD)
    texts = [client.get(p).text for p in (URL, f"/api/v1/comments/{first}/replies", REPORTED)]
    assert all("An answer" in t or "By Ana" in t for t in texts)
    texts.append(client.delete(f"{COMMENTS}/{first}").text)
    for text in texts:
        assert "user_id" not in text and "@x.io" not in text and not any(u["id"] in text for u in people)
