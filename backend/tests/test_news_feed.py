"""Reading a feed safely, word for word, and what is left out."""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.services import news_feed
from app.services.news_feed import ESPN, FeedError, own_link, plain, read_rss
from tests.news_data import PretendEspn, feed, item, link


def load(answer, **headers):
    espn = PretendEspn()
    espn.answer, espn.headers = answer, headers
    return asyncio.run(news_feed.load(ESPN, transport=espn.transport)), espn


def titles(*items):
    return [h.title for h in read_rss(ESPN, feed(*items)).headlines]


def test_a_headline_is_kept_word_for_word_with_its_source_and_link():
    title, summary = "Marlasca: “We’ll be back” – and 3 other things & more", "The  full\n back said   it twice."
    url = "https://www.espn.com/football/story/_/id/123/a-made-up-story?src=rss&x=1"
    (found,), espn = load(feed(item(title, 2, summary, url)))[0].headlines, load(feed())[1]
    assert (found.title, found.summary, found.source, found.url) == (title, "The full back said it twice.", "ESPN", url)
    assert abs(found.at - (datetime.now(timezone.utc) - timedelta(hours=2))) < timedelta(seconds=5) and len(found.id) == 16
    assert str(espn.asked[0].url) == "https://www.espn.com/espn/rss/soccer/news"


def test_markup_goes_and_a_headline_with_code_isnt_shown():
    assert titles(item("A <b>big</b> night &amp; a long one"), item("5 &lt; 6 goals")) == ["A big night & a long one", "5 < 6 goals"]
    bad = ["Hello <script>alert(1)</script>", "<style>p{}</style>Hello", '<iframe src="https://x.org"></iframe>Hi', "<svg onload=alert(1)>Hi", "", "   ", "<b></b>", "Hi\u202egnp.exe", "x" * 301]
    got = read_rss(ESPN, feed(*(item(t) for t in bad), item("A good one")))
    assert [h.title for h in got.headlines] == ["A good one"] and got.left_out == len(bad)
    assert titles(item('Tap <a href="javascript:alert(1)" onclick="x()">here</a>')) == ["Tap here"]  # only the words are left


def test_a_summary_that_cant_be_shown_as_it_is_isnt_shown():
    got = read_rss(ESPN, feed(item("One", summary="<script>x</script>Hi"), item("Two", summary="y" * 1501), item("Three", summary="Fine.")))
    assert [h.summary for h in got.headlines] == [None, None, "Fine."]


@pytest.mark.parametrize("url", [
    "http://www.espn.com/a", "https://espn.com.evil.org/a", "https://evil.org/espn.com", "https://notespn.com/a", "https://www.espn.com@evil.org/a", "https://user:pw@www.espn.com/a",
    "https://www.espn.com:8443/a", "javascript:alert(1)", "//www.espn.com/a", "", "https://www.espn.com/a b", "https://www.espn.com\\@evil.org/", 'https://www.espn.com/"onclick', "https://[/", "https://www.еspn.com/a",
])  # fmt: skip
def test_a_foreign_link_is_left_out(url):
    assert not own_link(url, "espn.com")
    if url:
        assert titles(item("Foreign", url=url), item("Own", url=link(1))) == ["Own"]


def test_espns_own_sites_are_fine():
    assert all(own_link(u, "espn.com") for u in ("https://www.espn.com/a?b=c&d=e#f", "https://espn.com/a", "https://africa.espn.com/a"))


BOMB = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "ha"><!ENTITY b "&a;&a;&a;">]><rss><channel><item><title>&b;</title></item></channel></rss>'


@pytest.mark.parametrize("answer", [
    b"", b"<rss><channel><item>", b"<html><body>Sorry</body></html>", b"\xff\xfe\x00", b"{}", b"<rss></rss>", feed(item("A"))[:-30], BOMB.encode(), BOMB.encode("utf-16"),
    BOMB.replace("<!DOCTYPE r [", '<!doctype r SYSTEM "file:///etc/passwd" [').encode(), b'<?xml version="1.0" encoding="utf-7"?>+ADw-rss+AD4-',
])  # fmt: skip
def test_a_broken_or_dangerous_feed_is_refused(answer):
    with pytest.raises(FeedError, match="wasn’t a feed"):
        load(answer)


def test_an_empty_feed_is_fine():
    assert load(feed())[0].headlines == []


def test_an_item_with_something_missing_doesnt_stop_the_others():
    broken = ["<item></item>", "<item><title>No link</title></item>", f"<item><title>No date</title><link>{link(1)}</link></item>", f"<item><title>Bad date</title><link>{link(2)}</link><pubDate>soon</pubDate></item>"]
    got = read_rss(ESPN, feed(*broken, item("Fine")))
    assert [h.title for h in got.headlines] == ["Fine"] and got.left_out == 4


def test_the_answer_has_a_limit():
    with pytest.raises(FeedError, match="too big"):
        load(b"<rss>" + b" " * news_feed.MOST_BYTES)
    assert len(read_rss(ESPN, feed(*(item(f"Number {n}") for n in range(300)))).headlines) == news_feed.MOST_ITEMS


def test_errors_redirects_and_compressed_answers():
    for status in (403, 404, 500, 503):
        with pytest.raises(FeedError, match=f"error \\({status}\\)"):
            load(status)
    espn = PretendEspn()
    espn.answer, espn.headers = 302, {"Location": "https://evil.org/feed"}
    with pytest.raises(FeedError):
        asyncio.run(news_feed.load(ESPN, transport=espn.transport))
    assert len(espn.asked) == 1 and espn.asked[0].headers["Accept-Encoding"] == "identity"
    for problem in (httpx.ConnectError("no"), httpx.ReadTimeout("slow")):
        with pytest.raises(FeedError, match="didn’t answer"):
            load(problem)


def test_a_slow_answer_ends_after_the_time_limit(monkeypatch):
    monkeypatch.setattr(news_feed, "TIMEOUT", 0.05)

    async def slowly(request):
        await asyncio.sleep(5)

    with pytest.raises(FeedError, match="didn’t answer"):
        asyncio.run(news_feed.load(ESPN, transport=httpx.MockTransport(slowly)))


def test_no_headline_is_in_the_log(caplog):
    caplog.set_level(logging.DEBUG)
    load(feed(item("Zubeldain is a secret word")))
    assert "Zubeldain" not in caplog.text


# -- the times in ESPN's regional editions -------------------------------------------------------------------------
def ages(got):
    now = datetime.now(timezone.utc)
    return [round((now - h.at).total_seconds() / 3600, 1) for h in got.headlines]


def test_the_same_link_twice_has_the_earlier_time():
    assert ages(read_rss(ESPN, feed(item("Once", 5, url=link(1)), item("Again", 1, url=link(1))))) == [5]


def test_the_label_of_the_times_counts():
    got = read_rss(ESPN, feed(*(item(f"N{h}", h) for h in (1, 2, 5, 30))))
    assert ages(got) == [1, 2, 5, 30] and got.zone is None


def test_times_of_another_region_with_the_same_label():
    hours = (0.7, 1, 2, 8, 30)
    got = read_rss(ESPN, feed(*(item(f"N{h}", h, zone="Asia/Kolkata") for h in hours)))
    assert got.zone == "Asia/Kolkata" and ages(got) == list(hours) and got.left_out == 0


def test_the_region_stays_while_there_is_nothing_new():
    night = feed(*(item(f"N{h}", h, zone="Asia/Kolkata") for h in (7, 8, 9, 30)))
    assert ages(read_rss(ESPN, night, "Asia/Kolkata")) == [7, 8, 9, 30]


def test_one_time_in_the_future_changes_nothing_for_the_others():
    got = read_rss(ESPN, feed(item("Too early", -5), item("A", 1), item("B", 2), item("C", 3)))
    assert got.zone is None and [h.title for h in got.headlines] == ["A", "B", "C"] and got.left_out == 1


def test_a_clock_that_is_a_little_ahead_isnt_in_the_future():
    assert ages(read_rss(ESPN, feed(item("A", -0.1)))) == [0]
