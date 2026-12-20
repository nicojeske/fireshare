"""Scribe step: keyterms, normaliser (synthetic replies only) and Clip Context via a fake client."""
import pytest

from fireshare import db
from fireshare.enrichment import runner
from fireshare.enrichment.steps import scribe
from fireshare.models import GameMetadata, VideoGameLink
from conftest import clip_context, run_enrichment

CTX = "/api/library/clips/{}/context"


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

def test_clip_gets_anonymous_transcript_and_scribe_laughter(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    scribe_client.reply = {"language_code": "deu", "speaker_names": {"speaker_0": "Guess"}, "words": [
        _word("Hallo", 0.1, 0.4), _word("(lacht)", 0.5, 0.9, "speaker_1", kind="audio_event"),
        _word("Tach", 1.0, 1.3, "speaker_1")]}
    vid = upload_clip("t")
    run_enrichment(app)
    c = clip_context(admin_client, vid)
    anon = {"name": None, "person_id": None, "status": "anonymous", "score": None, "has_voice": True}
    assert c["transcript"]["speakers"] == [{"label": "speaker_0", **anon}, {"label": "speaker_1", **anon}]
    assert [t["text"] for t in c["transcript"]["turns"]] == ["Hallo", "Tach"]
    assert c["transcript"]["words"][0] == {"text": "Hallo", "start": 0.1, "end": 0.4, "speaker": "speaker_0"}
    assert [x for x in c["audio_cues"] if x["source"] == "scribe"] == [
        {"t": 0.5, "end": 0.9, "source": "scribe", "kind": "laughter"}]
    assert "Guess" not in str(c)
    s = c["steps"]["scribe"]
    assert (s["status"], s["provider"], s["model"], s["prompt_version"]) == ("done", "elevenlabs", "scribe_v3", "1")
    assert scribe_client.calls[0]["audio_exists"] and scribe_client.calls[0]["audio_suffix"] == ".ogg"


def test_fake_receives_lore_person_and_game_keyterms(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    assert admin_client.put("/api/admin/group-lore", json={"note": "n", "terms": ["Flunkerball", "Kasten"]}
                            ).status_code == 200
    tag = admin_client.post("/api/tags", json={"name": "Ana"}).get_json()["id"]
    assert admin_client.put(f"/api/admin/persons/{tag}", json={"user_id": None}).status_code == 200
    vid = upload_clip("k")
    with app.app_context():
        game = GameMetadata(name="Rocket League")
        db.session.add(game)
        db.session.commit()
        db.session.add(VideoGameLink(video_id=vid, game_id=game.id))
        db.session.commit()
    run_enrichment(app)
    assert scribe_client.calls[0]["keyterms"] == ["Rocket League", "Ana", "Flunkerball", "Kasten"]
    assert clip_context(admin_client, vid)["steps"]["scribe"]["lore_hash"]


def test_empty_lore_no_people_no_game_sends_no_keyterms(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    upload_clip("e")
    run_enrichment(app)
    assert scribe_client.calls[0]["keyterms"] == []


def test_no_speech_clip_has_empty_transcript(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    scribe_client.reply = {"language_code": "deu", "text": "", "words": []}
    vid = upload_clip("quiet")
    run_enrichment(app)
    c = clip_context(admin_client, vid)
    assert c["steps"]["scribe"]["status"] == "done"
    assert c["transcript"]["turns"] == [] and c["transcript"]["speakers"] == []


def test_malformed_reply_fails_step_after_retries(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    scribe_client.reply = {"oops": True}
    vid = upload_clip("bad")
    run_enrichment(app)
    c = clip_context(admin_client, vid)
    assert c["steps"]["scribe"]["status"] == "failed"
    assert c["transcript"] == {}
    assert len(scribe_client.calls) == 3


def test_unenriched_clip_has_empty_transcript(admin_client, upload_clip):
    assert clip_context(admin_client, upload_clip("plain"))["transcript"] == {}


# --- word confidence ---------------------------------------------------------

def test_normalise_keeps_word_confidence_and_flags_unsure_words():
    raw = {"words": [{**_word("sicher", 0, 0.4), "logprob": -0.01},
                     {**_word("Mongo", 0.5, 0.9), "logprob": -1.23456}, _word("ohne", 1.0, 1.2)]}
    words = scribe.normalise(raw)["words"]
    assert [w.get("logprob") for w in words] == [-0.01, -1.235, None]
    assert [scribe.is_unsure(w) for w in words] == [False, True, False]


def test_group_turns_renders_words_and_splits_on_speaker_or_pause():
    words = [{"text": "a", "start": 0, "end": 1, "speaker": "s0"}, {"text": "b", "start": 1.5, "end": 2, "speaker": "s0"},
             {"text": "c", "start": 5, "end": 6, "speaker": "s0"}, {"text": "d", "start": 6, "end": 7, "speaker": "s1"}]
    assert [t["text"] for t in scribe.group_turns(words)] == ["a b", "c", "d"]
    assert scribe.group_turns(words, lambda w: w["text"].upper())[0]["text"] == "A B"


def test_clip_context_marks_unsure_words(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    scribe_client.reply = {"words": [{**_word("Hallo", 0.1, 0.4), "logprob": -0.1},
                                     {**_word("Mongo", 0.5, 0.9), "logprob": -2.0}]}
    vid = upload_clip("unsure")
    run_enrichment(app)
    words = clip_context(admin_client, vid)["transcript"]["words"]
    assert ["unsure" in w for w in words] == [False, True] and words[1]["unsure"] is True


def test_renormalise_backfills_confidence_from_stored_raw_reply(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    from fireshare.enrichment import admin
    from fireshare.enrichment.models import EnrichmentStep
    scribe_client.reply = {"words": [{**_word("Hallo", 0.1, 0.4), "logprob": -2.0}]}
    vid = upload_clip("old")
    run_enrichment(app)
    with app.app_context():
        row = EnrichmentStep.query.filter_by(video_id=vid, step="scribe").one()
        old = dict(row.output, words=[{k: v for k, v in w.items() if k != "logprob"} for w in row.output["words"]])
        row.output = old  # as written before normalise kept logprob
        db.session.commit()
        assert admin.renormalise_scribe() == 1
        assert EnrichmentStep.query.filter_by(video_id=vid, step="scribe").one().output["words"][0]["logprob"] == -2.0
        assert admin.renormalise_scribe() == 0
    assert clip_context(admin_client, vid)["transcript"]["words"][0]["unsure"] is True


def test_renormalise_skips_clips_without_a_raw_reply(app, admin_client, upload_clip, enrichment_keys, scribe_client):
    from fireshare.enrichment import admin, storage
    vid = upload_clip("noraw")
    run_enrichment(app)
    with app.app_context():
        storage.delete_raw(vid)
        assert admin.renormalise_scribe() == 0


def _turn_cases():
    import json
    from pathlib import Path
    return json.loads((Path(__file__).parent / "fixtures" / "turn_cases.json").read_text())


@pytest.mark.parametrize("case", _turn_cases(), ids=lambda c: c["name"])
def test_group_turns_follows_the_shared_turn_fixture(case):
    assert scribe.group_turns(case["words"]) == case["turns"]
