"""Scribe step: keyterms, normaliser (synthetic replies only) and Clip Context via a fake client."""
import pytest

from fireshare import db
from fireshare.enrichment import runner
from fireshare.enrichment.steps import scribe
from fireshare.models import GameMetadata, VideoGameLink

CTX = "/api/library/clips/{}/context"


@pytest.fixture
def keys(monkeypatch):
    monkeypatch.setenv("ELEVENLABS_API_KEY", "x")
    monkeypatch.setenv("OPENROUTER_API_KEY", "y")


@pytest.fixture
def upload(admin_client, make_clip):
    counter = iter(range(1000))

    def _upload(title="clip"):
        n = next(counter)
        clip = make_clip(f"{title}.mp4", duration=1.0, color=["red", "blue", "green"][n % 3], freq=500 + 40 * n)
        with clip.open("rb") as f:
            assert admin_client.post("/api/upload", data={"file": (f, f"{title}.mp4")},
                                     content_type="multipart/form-data").status_code == 201
        vids = admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"]
        return next(v["video_id"] for v in vids if v["info"]["title"] == title)
    return _upload


def run(app):
    with app.app_context():
        return runner.run_until_idle(ignore_backoff=True)


def ctx(client, vid):
    return client.get(CTX.format(vid)).get_json()


def _word(text, start, end, speaker="speaker_0", kind="word"):
    return {"text": text, "type": kind, "start": start, "end": end, "speaker_id": speaker}


# --- keyterms -------------------------------------------------------------

def test_keyterms_combine_sources_and_work_with_empty_lore():
    assert scribe.assemble_keyterms([], [], None) == []
    assert scribe.assemble_keyterms(["Flunkerball", "Kasten"], ["Ana", "Ben"], "Rocket League") == [
        "Rocket League", "Ana", "Ben", "Flunkerball", "Kasten"]


def test_keyterms_drop_duplicates_and_unusable_terms():
    terms = scribe.assemble_keyterms(["ana", "x" * 51, "one two three four five six", "bad[term]", "  ok  "],
                                     ["Ana"], "")
    assert terms == ["Ana", "ok"]


def test_keyterms_cut_to_limit_keeping_game_and_people_first(monkeypatch):
    monkeypatch.setattr(scribe, "MAX_KEYTERMS", 3)
    assert scribe.assemble_keyterms(["l1", "l2"], ["Ana", "Ben"], "Game") == ["Game", "Ana", "Ben"]


# --- normaliser -----------------------------------------------------------

def test_normalise_normal_reply():
    raw = {"language_code": "deu", "speaker_names": {"speaker_0": "Alice Guess"}, "words": [
        _word("Hallo", 0.0, 0.4), {"text": " ", "type": "spacing", "start": 0.4, "end": 0.5},
        _word("Welt", 0.5, 0.9), _word("(lacht)", 1.0, 1.6, "speaker_1", kind="audio_event"),
        _word("Musik", 1.0, 1.2, kind="audio_event"),
        _word("Nein", 5.0, 5.3, "speaker_1"), {"text": "ohnezeit", "type": "word", "speaker_id": "speaker_1"}]}
    out = scribe.normalise(raw)
    assert out["speakers"] == ["speaker_0", "speaker_1"]
    assert [w["text"] for w in out["words"]] == ["Hallo", "Welt", "Nein"]
    assert out["turns"] == [{"speaker": "speaker_0", "start": 0.0, "end": 0.9, "text": "Hallo Welt"},
                            {"speaker": "speaker_1", "start": 5.0, "end": 5.3, "text": "Nein"}]
    assert out["laughter"] == [{"start": 1.0, "end": 1.6, "speaker": "speaker_1"}]
    assert "Alice" not in str(out)


def test_normalise_english_laughter_label():
    out = scribe.normalise({"words": [_word("(laughter)", 2, 3, kind="audio_event")]})
    assert out["laughter"][0]["start"] == 2


def test_normalise_no_speech_is_empty_not_an_error():
    out = scribe.normalise({"language_code": "deu", "text": "", "words": []})
    assert (out["speakers"], out["turns"], out["words"], out["laughter"]) == ([], [], [], [])


@pytest.mark.parametrize("bad", [None, "oops", [], {}, {"words": "x"}, {"words": ["x"]}])
def test_normalise_rejects_malformed_reply(bad):
    with pytest.raises(ValueError):
        scribe.normalise(bad)


# --- through the runner and Clip Context ------------------------------------

def test_clip_gets_anonymous_transcript_and_scribe_laughter(app, admin_client, upload, keys, scribe_client):
    scribe_client.reply = {"language_code": "deu", "speaker_names": {"speaker_0": "Guess"}, "words": [
        _word("Hallo", 0.1, 0.4), _word("(lacht)", 0.5, 0.9, "speaker_1", kind="audio_event"),
        _word("Tach", 1.0, 1.3, "speaker_1")]}
    vid = upload("t")
    run(app)
    c = ctx(admin_client, vid)
    anon = {"name": None, "person_id": None, "status": "anonymous", "score": None}
    assert c["transcript"]["speakers"] == [{"label": "speaker_0", **anon}, {"label": "speaker_1", **anon}]
    assert [t["text"] for t in c["transcript"]["turns"]] == ["Hallo", "Tach"]
    assert c["transcript"]["words"][0] == {"text": "Hallo", "start": 0.1, "end": 0.4, "speaker": "speaker_0"}
    assert [x for x in c["audio_cues"] if x["source"] == "scribe"] == [
        {"t": 0.5, "end": 0.9, "source": "scribe", "kind": "laughter"}]
    assert "Guess" not in str(c)
    s = c["steps"]["scribe"]
    assert (s["status"], s["provider"], s["model"], s["prompt_version"]) == ("done", "elevenlabs", "scribe_v3", "1")
    assert scribe_client.calls[0]["audio_exists"] and scribe_client.calls[0]["audio_suffix"] == ".ogg"


def test_fake_receives_lore_person_and_game_keyterms(app, admin_client, upload, keys, scribe_client):
    assert admin_client.put("/api/admin/group-lore", json={"note": "n", "terms": ["Flunkerball", "Kasten"]}
                            ).status_code == 200
    tag = admin_client.post("/api/tags", json={"name": "Ana"}).get_json()["id"]
    assert admin_client.put(f"/api/admin/persons/{tag}", json={"user_id": None}).status_code == 200
    vid = upload("k")
    with app.app_context():
        game = GameMetadata(name="Rocket League")
        db.session.add(game)
        db.session.commit()
        db.session.add(VideoGameLink(video_id=vid, game_id=game.id))
        db.session.commit()
    run(app)
    assert scribe_client.calls[0]["keyterms"] == ["Rocket League", "Ana", "Flunkerball", "Kasten"]
    assert ctx(admin_client, vid)["steps"]["scribe"]["lore_hash"]


def test_empty_lore_no_people_no_game_sends_no_keyterms(app, admin_client, upload, keys, scribe_client):
    upload("e")
    run(app)
    assert scribe_client.calls[0]["keyterms"] == []


def test_no_speech_clip_has_empty_transcript(app, admin_client, upload, keys, scribe_client):
    scribe_client.reply = {"language_code": "deu", "text": "", "words": []}
    vid = upload("quiet")
    run(app)
    c = ctx(admin_client, vid)
    assert c["steps"]["scribe"]["status"] == "done"
    assert c["transcript"]["turns"] == [] and c["transcript"]["speakers"] == []


def test_malformed_reply_fails_step_after_retries(app, admin_client, upload, keys, scribe_client):
    scribe_client.reply = {"oops": True}
    vid = upload("bad")
    run(app)
    c = ctx(admin_client, vid)
    assert c["steps"]["scribe"]["status"] == "failed"
    assert c["transcript"] == {}
    assert len(scribe_client.calls) == 3


def test_unenriched_clip_has_empty_transcript(admin_client, upload):
    assert ctx(admin_client, upload("plain"))["transcript"] == {}
