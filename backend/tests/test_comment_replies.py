"""Replies to match comments: one level deep, with the same rules as comments, and left out of
the list, the top two and the total."""

import pytest

from app.core.rate_limit import RateLimiter
from app.routers import comments as comments_router
from app.services import comments, profiles
from tests.test_comments import (  # noqa: F401 (db is a fixture)
    ADMIN, ANA, BEN, CAM, DEV, REPORTED, URL, as_user, database_error, db, flag, hide, ids, like, listed, post,
)  # fmt: skip
from tests.test_like_notifications import bell, inbox, titles  # noqa: F401 (bell is a fixture)

GONE = "That comment is no longer there."


def reply(user, to, body="Agreed", url=URL):
    return as_user(user).post(url, json={"body": body, "reply_to": to})


def replies(user, comment_id):
    return as_user(user).get(f"/api/v1/comments/{comment_id}/replies")


@pytest.fixture
def parent(db):
    return post(ANA).json()["id"]


def row(db, comment_id):
    return next(r for r in db.tables["match_comments"] if r["id"] == comment_id)


# -- posting -------------------------------------------------------------------------------
def test_a_reply_goes_under_its_comment(db, parent):
    resp = reply(BEN, parent)
    body = resp.json()
    assert resp.status_code == 201
    assert (body["parent_id"], body["body"], body["author_name"], body["is_mine"], body["reply_count"]) == (parent, "Agreed", "Ben", True, 0)
    saved = row(db, body["id"])
    assert (saved["parent_id"], saved["reply_to_id"], saved["external_match_id"]) == (parent, None, 7)
    assert BEN["id"] not in resp.text and db.loop_calls == 0


def test_an_answer_to_a_reply_goes_under_the_same_comment(db, parent):
    first = reply(BEN, parent).json()["id"]
    second = reply(ANA, first).json()
    third = reply(CAM, second["id"]).json()
    assert second["parent_id"] == third["parent_id"] == parent
    assert (row(db, second["id"])["reply_to_id"], row(db, third["id"])["reply_to_id"]) == (first, second["id"])
    assert ids(replies(ANA, parent).json()["replies"]) == [first, second["id"], third["id"]]


@pytest.mark.parametrize("body", ["", "x" * 501, "fuck this"])
def test_the_text_rules_are_the_same(db, parent, body):
    assert reply(BEN, parent, body=body).status_code == 422
    assert len(db.tables["match_comments"]) == 1


def test_comments_and_replies_share_the_rate_limit(db, monkeypatch, parent):
    monkeypatch.setattr(comments_router, "post_limiter", RateLimiter(1, 10))
    assert [post(BEN).status_code, reply(BEN, parent).status_code] == [201, 429]
    assert [reply(CAM, parent).status_code, post(CAM).status_code] == [201, 429]


@pytest.mark.parametrize("to", [99, "other match"])
def test_replying_to_a_comment_that_isnt_there(db, to):
    if to == "other match":
        to = post(ANA, url="/api/v1/comments/matches/8").json()["id"]
    before = len(db.tables.get("match_comments", []))
    resp = reply(BEN, to)
    assert resp.status_code == 404 and resp.json()["detail"] == GONE
    assert len(db.tables["match_comments"]) == before


def test_the_comment_is_deleted_while_replying(db, monkeypatch, parent):
    found = comments._find

    def then_deleted(*args):
        result = found(*args)
        db.tables["match_comments"].clear()
        return result

    monkeypatch.setattr(comments, "_find", then_deleted)
    resp = reply(BEN, parent)
    assert resp.status_code == 404 and resp.json()["detail"] == GONE


@pytest.mark.parametrize("extra", [{"reply_to": 0}, {"reply_to": "x"}, {"parent_id": 1}, {"reply_to_id": 1}])
def test_bad_fields_are_refused(db, parent, extra):
    assert as_user(BEN).post(URL, json={"body": "Hi", **extra}).status_code == 422
    assert as_user(ANA).patch(f"/api/v1/comments/{parent}", json={"body": "Hi", **extra}).status_code == 422  # nor when editing


# -- reading -------------------------------------------------------------------------------
def test_replies_are_not_in_the_list_the_top_or_the_total(db, parent):
    other = post(CAM).json()["id"]
    best = reply(BEN, parent).json()["id"]
    for user in (ANA, CAM):
        like(user, best)
    for sort in ("newest", "liked"):
        body = listed(ANA, sort=sort)
        assert ids(body["comments"]) == ids(body["top"]) == [other, parent] and body["total"] == 2
        assert [c["reply_count"] for c in body["comments"]] == [0, 1]
        assert [c["parent_id"] for c in body["comments"]] == [None, None]


def test_replies_come_oldest_first_with_what_you_liked(db, parent):
    first, second = (reply(BEN, parent, body=b).json()["id"] for b in ("1", "2"))
    reply(BEN, post(ANA).json()["id"], body="Another thread")
    like(ANA, second)
    resp = replies(ANA, parent)
    body = resp.json()
    assert body["total"] == 2
    assert [(r["id"], r["liked_by_me"], r["like_count"], r["is_mine"]) for r in body["replies"]] == [(first, False, 0, False), (second, True, 1, False)]
    assert not any(secret in resp.text for secret in ("user_id", "reply_to_id", "hidden", ANA["id"], BEN["id"], "@x.io"))
    assert db.loop_calls == 0


def test_only_the_latest_are_sent(db, monkeypatch, parent):
    monkeypatch.setattr(comments, "MAX_REPLIES", 2)
    made = [reply(BEN, parent).json()["id"] for _ in range(3)]
    body = replies(ANA, parent).json()
    assert ids(body["replies"]) == made[1:] and body["total"] == 3


def test_no_replies_yet_and_no_comment(db, parent):
    assert replies(BEN, parent).json() == {"replies": [], "total": 0}
    resp = replies(BEN, 99)
    assert resp.status_code == 404 and resp.json()["detail"] == GONE


# -- editing, deleting, liking and reporting -----------------------------------------------
def test_a_reply_is_edited_and_deleted_by_its_author_only(db, parent):
    mine = reply(BEN, parent).json()["id"]
    path = f"/api/v1/comments/{mine}"
    assert as_user(ANA).patch(path, json={"body": "Hacked"}).status_code == 404
    assert as_user(ANA).delete(path).status_code == 404  # not even by the comment's author
    edited = as_user(BEN).patch(path, json={"body": "Edited"}).json()
    assert (edited["body"], edited["parent_id"]) == ("Edited", parent) and edited["edited_at"]
    assert as_user(BEN).patch(path, json={"body": "fuck"}).status_code == 422
    assert as_user(BEN).delete(path).status_code == 204
    assert listed(ANA)["comments"][0]["reply_count"] == 0


def test_deleting_a_comment_deletes_its_replies(db, parent):
    first = reply(BEN, parent).json()["id"]
    reply(CAM, first)
    kept = reply(BEN, post(CAM).json()["id"]).json()["id"]
    assert as_user(ANA).delete(f"/api/v1/comments/{parent}").status_code == 204
    assert [r["id"] for r in db.tables["match_comments"] if r["parent_id"]] == [kept]


def test_an_answer_stays_when_the_reply_it_answers_is_deleted(db, parent):
    first = reply(BEN, parent).json()["id"]
    second = reply(CAM, first).json()["id"]
    as_user(BEN).delete(f"/api/v1/comments/{first}")
    assert ids(replies(ANA, parent).json()["replies"]) == [second]


def test_likes_on_replies(db, parent):
    mine = reply(BEN, parent).json()["id"]
    assert like(BEN, mine).status_code == 403
    assert like(ANA, mine).json() == {"id": mine, "like_count": 1, "liked_by_me": True}
    assert listed(ANA)["comments"][0]["like_count"] == 0


def test_a_like_on_a_reply_links_to_the_reply(db, parent):
    mine = reply(BEN, parent).json()["id"]
    like(ANA, mine)
    n = inbox(BEN)["notifications"][0]
    assert (n["title"], n["link"]) == ("Ana liked your comment on FC Barcelona vs Sevilla FC", f"/results/7#comment-{parent}-reply-{mine}")
    assert titles(ANA) == ["Ben replied to your comment on FC Barcelona vs Sevilla FC"]  # nothing about the like


# -- hidden --------------------------------------------------------------------------------
def test_a_reply_hidden_at_its_third_report(db, parent):
    good, bad = reply(CAM, parent).json()["id"], reply(ANA, parent).json()["id"]
    hide(bad)
    assert [ids(replies(u, parent).json()["replies"]) for u in (BEN, ANA, ADMIN)] == [[good], [good, bad], [good, bad]]
    assert [replies(u, parent).json()["total"] for u in (BEN, ANA, ADMIN)] == [1, 2, 2]
    # The count on the comment is what each of them gets to see.
    for part in ("comments", "top"):
        assert [listed(u)[part][0]["reply_count"] for u in (BEN, ANA, ADMIN)] == [1, 2, 2]
    assert [r["hidden_reports"] for r in replies(ADMIN, parent).json()["replies"]] == [None, 3]
    for text in (replies(ANA, parent).text, as_user(ANA).get(URL).text):  # the author isn't told
        assert "hidden" not in text and "report" not in text


def test_the_count_leaves_out_hidden_replies_you_cant_see(db, parent):
    bad = [reply(u, parent).json()["id"] for u in (BEN, BEN, CAM)]
    reply(DEV, parent)
    for i in bad:
        row(db, i)["hidden_at"] = "2026-12-25T12:00:00+00:00"
    assert row(db, parent)["reply_count"] == 4  # the database counts them all
    counts = {u["id"]: (c["reply_count"], c["replies_left_out"]) for u in (ANA, BEN, CAM, ADMIN) for c in listed(u)["comments"]}
    # Realtime sends 4 to everyone; what is left out turns it into the user's own count.
    assert counts == {ANA["id"]: (1, 3), BEN["id"]: (3, 1), CAM["id"]: (2, 2), ADMIN["id"]: (4, 0)}
    for user in (ANA, BEN, CAM, ADMIN):
        assert replies(user, parent).json()["total"] == counts[user["id"]][0]


def test_editing_gives_the_same_count_as_the_list(db, parent):
    reply(BEN, parent)
    hide(reply(CAM, parent).json()["id"])
    edited = as_user(ANA).patch(f"/api/v1/comments/{parent}", json={"body": "New"}).json()
    assert edited == listed(ANA)["comments"][0] and (edited["reply_count"], edited["replies_left_out"]) == (1, 1)


@pytest.mark.parametrize("method,path", [("PUT", "like"), ("DELETE", "like"), ("POST", "report")])
def test_nobody_can_like_or_report_a_reply_under_a_hidden_comment(db, parent, method, path):
    answer = reply(DEV, parent).json()["id"]
    hide(parent)
    resp = as_user(BEN).request(method, f"/api/v1/comments/{answer}/{path}")
    assert resp.status_code == 404 and resp.json()["detail"] == GONE
    assert as_user(ANA).request(method, f"/api/v1/comments/{answer}/{path}").status_code in (200, 204)  # its author sees the thread


def test_answering_what_you_cant_see(db, parent):
    bad = reply(ANA, parent).json()["id"]
    hide(bad)
    assert [reply(u, bad).status_code for u in (BEN, ANA, ADMIN)] == [404, 201, 201]


def test_a_hidden_comment_hides_its_replies(db, parent):
    answer = reply(DEV, parent).json()["id"]
    hide(parent)
    for resp in (replies(BEN, parent), reply(BEN, parent), reply(DEV, answer)):  # answering a reply in it doesn't help
        assert resp.status_code == 404 and resp.json()["detail"] == GONE
    for user in (ANA, ADMIN):
        assert answer in ids(replies(user, parent).json()["replies"])
        assert reply(user, answer).status_code == 201


# -- moderation ----------------------------------------------------------------------------
def test_the_panel_lists_reported_replies_with_their_comment(db, parent):
    bad = reply(BEN, parent).json()["id"]
    reply(CAM, parent)
    flag(ANA, bad)
    flag(BEN, parent)
    rows = {r["id"]: r for r in as_user(ADMIN).get(REPORTED).json()["comments"]}
    assert (rows[bad]["parent_id"], rows[bad]["reports"], rows[bad]["match"]["home"]) == (parent, 1, "FC Barcelona")
    assert (rows[parent]["parent_id"], rows[parent]["reply_count"]) == (None, 2)


def test_moderators_keep_and_remove_replies(db, parent):
    bad = reply(BEN, parent).json()["id"]
    for user in (ANA, CAM, DEV):
        flag(user, bad)
    assert listed(CAM)["comments"][0]["reply_count"] == 0
    client = as_user(ADMIN)
    assert client.delete(f"/api/v1/admin/comments/{bad}/reports").status_code == 204
    assert listed(CAM)["comments"][0]["reply_count"] == 1
    assert as_user(ADMIN).delete(f"/api/v1/admin/comments/{bad}").status_code == 204
    assert replies(ANA, parent).json()["replies"] == []


def test_a_removed_comment_takes_its_replies(db, parent):
    reply(BEN, parent)
    assert as_user(ADMIN).delete(f"/api/v1/admin/comments/{parent}").status_code == 204
    assert db.tables["match_comments"] == []


def test_the_server_says_who_can_moderate(db, monkeypatch, parent):
    assert [listed(u)["can_moderate"] for u in (ANA, ADMIN)] == [False, True]
    bad = reply(ANA, parent).json()["id"]
    hide(bad)
    monkeypatch.setattr(profiles, "can_moderate", lambda user: user["id"] == BEN["id"])
    assert [listed(u)["can_moderate"] for u in (BEN, ADMIN)] == [True, False]
    assert [listed(u)["comments"][0]["reply_count"] for u in (BEN, ADMIN)] == [1, 0]
    assert replies(BEN, parent).json()["replies"][0]["hidden_reports"] == 3
    assert replies(ADMIN, parent).json()["replies"] == []
    assert [reply(u, bad).status_code for u in (BEN, ADMIN)] == [201, 404]


def test_other_database_errors_are_not_called_gone(db, monkeypatch, parent):
    monkeypatch.setattr(comments, "_find", lambda *_: (_ for _ in ()).throw(database_error("57014", "timeout")))
    assert reply(BEN, parent).status_code == 503
