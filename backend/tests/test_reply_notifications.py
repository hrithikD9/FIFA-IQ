"""People are told about replies to their comment: who, the text, grouping, the setting, and failures."""

import pytest

from app.routers import comments as comments_router
from app.services import reply_notifications
from tests.test_comment_replies import parent, reply  # noqa: F401 (parent is a fixture)
from tests.test_comments import ADMIN, ANA, BEN, CAM, DEV, URL, as_user, db, hide, post  # noqa: F401 (db is a fixture)
from tests.test_like_notifications import ON, at_the_same_moment, bell, inbox, read_all, titles  # noqa: F401 (bell is a fixture)

PREFS = "/api/v1/notifications/preferences"


def answer(user, to, **kwargs):
    resp = reply(user, to, **kwargs)
    assert resp.status_code == 201
    return resp.json()["id"]


def links(user=ANA):
    return [n["link"] for n in inbox(user)["notifications"]]


# -- who -----------------------------------------------------------------------------------
def test_the_comments_author_is_told_with_a_link_to_the_reply(db, parent):
    mine = answer(BEN, parent)
    body = inbox()
    n = body["notifications"][0]
    assert body["unread"] == 1
    assert (n["kind"], n["title"], n["link"]) == ("comment_reply", f"Ben replied to your comment{ON}", f"/results/7#comment-{parent}-reply-{mine}")
    assert titles(BEN) == []
    assert db.loop_calls == 0


def test_nobody_is_told_about_a_new_comment_or_their_own_reply(db, parent):
    post(BEN)
    answer(ANA, answer(ANA, parent))
    assert not db.tables.get("notifications")


def test_the_author_of_the_answered_reply_is_told_too(db, parent):
    first = answer(BEN, parent)
    second = answer(CAM, first)
    link = f"/results/7#comment-{parent}-reply-{second}"
    assert (titles(ANA), links(ANA)) == ([f"Cam and 1 other replied to your comment{ON}"], [link])
    assert (titles(BEN), links(BEN)) == ([f"Cam replied to your comment{ON}"], [link])
    assert titles(CAM) == []


def test_the_comments_author_answers_a_reply(db, parent):
    answer(ANA, answer(BEN, parent))
    assert titles(BEN) == [f"Ana replied to your comment{ON}"]
    assert titles(ANA) == [f"Ben replied to your comment{ON}"]  # nothing about her own


def test_nobody_is_told_twice_about_one_reply(db, parent):
    own = answer(ANA, parent)
    answer(BEN, own)  # Ana wrote both the comment and the answered reply
    assert titles(ANA) == [f"Ben replied to your comment{ON}"] and len(db.tables["notifications"]) == 1
    answer(CAM, parent)
    assert titles(ANA) == [f"Cam and 1 other replied to your comment{ON}"]  # one per top-level comment


def test_answering_yourself_tells_only_the_comments_author(db, parent):
    answer(BEN, answer(BEN, parent))
    assert titles(BEN) == [] and titles(ANA) == [f"Ben replied to your comment{ON}"]


def test_a_refused_reply_tells_nobody(db, parent):
    assert reply(BEN, parent, body="fuck").status_code == 422
    assert reply(BEN, 99).status_code == 404
    assert not db.tables.get("notifications")


def test_nobody_is_sent_to_a_thread_they_cant_see(db, parent):
    mine = answer(BEN, parent)
    hide(parent)
    answer(ANA, mine)  # Ana still sees her hidden comment, Ben doesn't
    assert titles(BEN) == []
    answer(ADMIN, mine)
    assert titles(BEN) == [] and titles(ANA) == [f"Fan u9-a and 1 other replied to your comment{ON}"]


# -- grouping ------------------------------------------------------------------------------
def test_more_replies_update_the_unread_notification_and_its_link(db, parent):
    answer(BEN, parent)
    first = inbox()["notifications"][0]["id"]
    answer(CAM, parent)
    assert titles() == [f"Cam and 1 other replied to your comment{ON}"]
    last = answer(DEV, parent)
    body = inbox()
    assert body["unread"] == 1 and [n["id"] for n in body["notifications"]] == [first]
    assert (titles(), links()) == ([f"Dev and 2 others replied to your comment{ON}"], [f"/results/7#comment-{parent}-reply-{last}"])


def test_people_are_counted_not_replies(db, parent):
    answer(BEN, parent)
    last = answer(BEN, parent)
    assert (titles(), links()) == ([f"Ben replied to your comment{ON}"], [f"/results/7#comment-{parent}-reply-{last}"])
    answer(CAM, parent)
    answer(BEN, parent)
    assert titles() == [f"Ben and 1 other replied to your comment{ON}"]


def test_after_reading_the_next_reply_starts_a_new_one(db, parent):
    for user in (BEN, CAM, BEN):  # Ben again: another reply, so he is named again
        answer(user, parent)
        read_all()
    answer(DEV, parent)
    assert titles() == [f"{name} replied to your comment{ON}" for name in ("Dev", "Ben", "Cam", "Ben")]
    assert inbox()["unread"] == 1


def test_deleted_and_hidden_replies_are_not_counted(db, parent):
    gone = answer(BEN, parent)
    bad = answer(DEV, parent)
    as_user(BEN).delete(f"/api/v1/comments/{gone}")
    hide(bad)
    answer(CAM, parent)
    assert titles() == [f"Cam replied to your comment{ON}"]


def test_a_deleted_notification_doesnt_stop_the_next(db, parent):
    answer(BEN, parent)
    for user, name in ((CAM, "Cam"), (DEV, "Dev")):
        as_user(ANA).delete(f"/api/v1/notifications/{inbox()['notifications'][0]['id']}")
        assert inbox() == {"notifications": [], "unread": 0}
        answer(user, parent)
        assert titles() == [f"{name} replied to your comment{ON}"] and inbox()["unread"] == 1  # without those before


def test_each_comment_has_its_own_apart_from_likes(db, parent):
    other = post(ANA).json()["id"]
    answer(BEN, parent)
    answer(BEN, other)
    as_user(BEN).put(f"/api/v1/comments/{parent}/like")
    assert sorted(titles()) == [f"Ben liked your comment{ON}", *[f"Ben replied to your comment{ON}"] * 2]


# -- the setting ---------------------------------------------------------------------------
def test_the_setting_is_on_by_default_and_apart_from_likes(db, parent):
    assert as_user(ANA).get(PREFS).json()["prefs"]["comment_reply"] is True
    as_user(ANA).put(PREFS, json={"prefs": {"comment_like": False}})
    first = answer(BEN, parent)
    assert titles() == [f"Ben replied to your comment{ON}"]
    assert as_user(ANA).put(PREFS, json={"prefs": {"comment_reply": False}}).json()["prefs"]["comment_reply"] is False
    answer(CAM, first)
    assert titles(ANA) == [f"Ben replied to your comment{ON}"]  # neither added to nor a new one
    assert titles(BEN) == [f"Cam replied to your comment{ON}"]  # Ben has it on


# -- text and privacy ----------------------------------------------------------------------
def test_no_email_or_user_id_reaches_the_author(db, parent):
    answer(CAM, answer(BEN, parent))
    rows = [str({k: v for k, v in n.items() if k != "user_id"}) for n in db.tables["notifications"]]  # user_id: the reader's own
    assert len(rows) == 2 and not any(secret in row for row in rows for u in (ANA, BEN, CAM) for secret in (u["id"], u["email"]))


def test_without_the_team_names_it_still_arrives(db):
    url = URL.replace("7", "9")  # a team isn't known yet
    answer(BEN, post(ANA, url=url).json()["id"], url=url)
    assert titles() == ["Ben replied to your comment"]


# -- failures and replies at the same moment -----------------------------------------------
def test_a_failure_never_breaks_the_reply(db, monkeypatch, caplog, parent):
    class Down:
        def table(self, name):
            raise RuntimeError("no connection")

    monkeypatch.setattr(reply_notifications, "supabase", Down())
    answer(BEN, parent)
    assert len(db.tables["match_comments"]) == 2 and titles() == []
    assert "Reply notification failed: no connection" in caplog.text


@pytest.mark.parametrize("op", ["upsert", "update"])
def test_two_replies_at_the_same_moment_are_both_counted(db, monkeypatch, op, parent):
    if op == "update":
        answer(BEN, parent)
    match = {"id": 7, "home_team": {"name": "FC Barcelona"}, "away_team": {"name": "Sevilla FC"}}

    def dev_replies():
        row = {**db.tables["match_comments"][0], "id": 50, "parent_id": parent, "user_id": DEV["id"], "author_name": "Dev"}
        db.tables["match_comments"].append(row)
        reply_notifications.notify(50, match)

    at_the_same_moment(db, monkeypatch, op, dev_replies)
    answer(CAM, parent)
    others = "1 other" if op == "upsert" else "2 others"
    assert (titles(), links()) == ([f"Dev and {others} replied to your comment{ON}"], [f"/results/7#comment-{parent}-reply-50"])


def test_reading_it_at_the_same_moment_starts_a_new_one(db, monkeypatch, parent):
    answer(BEN, parent)

    def read():
        db.tables["notifications"][0]["read_at"] = "2026-12-24T10:00:00+00:00"

    at_the_same_moment(db, monkeypatch, "update", read)
    answer(CAM, parent)
    assert titles() == [f"Cam replied to your comment{ON}", f"Ben replied to your comment{ON}"] and inbox()["unread"] == 1


def test_a_reply_already_in_a_notification_that_was_read_isnt_told_again(db, monkeypatch, parent):
    held = []
    with monkeypatch.context() as m:
        m.setattr(comments_router.reply_notifications, "notify", lambda *args: held.append(args))
        answer(BEN, parent)
        answer(CAM, parent)
    reply_notifications.notify(*held[0])  # finds both replies
    assert titles() == [f"Cam and 1 other replied to your comment{ON}"]
    read_all()
    reply_notifications.notify(*held[1])
    assert inbox()["unread"] == 0 and len(titles()) == 1
    answer(DEV, parent)
    assert inbox()["unread"] == 1
