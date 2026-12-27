"""Which emoji can be a reaction (services/emoji.py). That the emoji box has the same ones: emojiData.test.js in the frontend."""

import pytest

from app.services import emoji


def test_real_emoji_only():
    known = ["🎉", "❤️", "👍", "👍🏽", "#️⃣", "1️⃣", "🇧🇩", "🇦🇷", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "👨‍👩‍👧‍👦", "🧑🏿‍🤝‍🧑🏿"]
    assert [emoji.reaction(e) for e in known] == known
    for text in ("", " ", "heart", ":)", "1", "#", "a🎉", "🎉🎉", "🎉 ", "<b>", "\u200d", "🏽", "🇧", "👍️", "❤", "Ball", "🎉" * 100):
        assert emoji.reaction(text) is None, text


def test_the_quick_ones_keep_their_names():
    assert [emoji.reaction(e) for e in "⚽🔥👏😂😮"] == ["ball", "fire", "clap", "laugh", "wow"]
    assert [emoji.reaction(e) for e in ("ball", "fire", "clap", "laugh", "wow")] == ["ball", "fire", "clap", "laugh", "wow"]
    assert emoji.reaction("👏🏿") == "👏🏿"


def test_every_country_flag():
    flags = {e for e in emoji._ALLOWED if len(e) == 2 and all("🇦" <= c <= "🇿" for c in e)}
    assert len(flags) == 258 and {"🇧🇩", "🇧🇷", "🇪🇸", "🇪🇺", "🇺🇳", "🇽🇰", "🇵🇸", "🇹🇼"} <= flags


@pytest.fixture
def files(tmp_path, monkeypatch):
    (tmp_path / "emoji.txt").write_text("🖕 🖕🏻 🖕🏿\n🎉\n✌️ ✌🏻\n#️⃣\n", encoding="utf-8")
    monkeypatch.setattr(emoji, "DATA", tmp_path)
    return tmp_path / "left_out_emoji.txt"


def test_left_out_in_every_skin_tone(files):
    files.write_text("# 🎉 is only mentioned here\n\n🖕🏽\n ✌ \n", encoding="utf-8")  # another tone, and without the "in colour" mark
    left_out, allowed = emoji._load()
    assert left_out == ["🖕", "✌️"] and allowed == {"🎉", "#️⃣", *emoji.QUICK.values()}
    files.write_text("#️⃣\n", encoding="utf-8")  # not a comment
    assert emoji._load()[0] == ["#️⃣"]


def test_the_list_that_is_live():
    assert "🖕" in emoji.LEFT_OUT and [emoji.reaction(e) for e in ("🖕", "🖕🏽")] == [None, None]
    lines = [x for x in (emoji.DATA / "left_out_emoji.txt").read_text(encoding="utf-8").split("\n") if x and not x.startswith("# ")]
    assert len(emoji.LEFT_OUT) == len(lines), "a line that isn't one emoji of emoji.txt"
    assert not set(emoji.QUICK) & set(emoji.LEFT_OUT)
