"""Gemini step: normaliser (synthetic OpenRouter replies only) and Clip Context via a fake client."""
import json

import pytest

from conftest import clip_context, gemini_reply, mark_reviewed, run_enrichment
from fireshare.enrichment.steps import gemini


def _reply(**over):
    payload = {"summary": "Ana jumps and fails.", "visual_summary": "A car flips.",
               "visual_events": [{"t": 3, "type": "fail", "desc": "flip"}, {"t": 1.5, "type": "weird", "desc": "x"}],
               "key_moment": {"setup_start": 1, "payoff": 3, "reaction_end": 5}, "hud": "unreadable",
               "audio_cues": [{"t": 4, "kind": "scream", "desc": "yell"}, {"t": 2, "kind": "cheer", "desc": "yay"}]}
    payload.update(over)
    return gemini_reply(payload)


# --- normaliser -----------------------------------------------------------

def test_normalise_valid_reply():
    out = gemini.normalise(_reply())
    assert out["summary"] == "Ana jumps and fails."
    assert out["visual_summary"] == "A car flips."
    assert out["visual_events"] == [{"t": 1.5, "type": "other", "desc": "x"}, {"t": 3.0, "type": "fail", "desc": "flip"}]
    assert out["key_moment"] == {"setup_start": 1.0, "payoff": 3.0, "reaction_end": 5.0}
    assert out["hud"] == "unreadable"
    assert [c["kind"] for c in out["audio_cues"]] == ["cheer", "scream"]


def test_normalise_accepts_json_wrapped_in_prose_or_fences():
    raw = {"choices": [{"message": {"content": "```json\n" + json.dumps({"summary": "s"}) + "\n```"}}]}
    out = gemini.normalise(raw)
    assert out["summary"] == "s" and out["key_moment"] is None and out["visual_events"] == []


@pytest.mark.parametrize("raw", [
    {"choices": [{"message": {"content": ""}, "finish_reason": "length"}]},
    {"choices": [{"message": {"content": None}}]},
    {"choices": []},
    {"error": {"message": "nope"}},
    None,
    {"choices": [{"message": {"content": "sorry, I cannot watch videos"}}]},
    {"choices": [{"message": {"content": '{"summary": "cut off'}}]},
    {"choices": [{"message": {"content": "{}"}}]},
])
def test_normalise_rejects_empty_or_unparseable(raw):
    with pytest.raises(ValueError):
        gemini.normalise(raw)


def test_normalise_drops_score_fields_and_malformed_entries():
    out = gemini.normalise(_reply(funny_score=9, importance=3, recap_worthy=True,
                                  visual_events=[{"t": 1, "type": "win", "desc": "ok", "funny_score": 8},
                                                 {"type": "win"}, "junk"],
                                  key_moment={"setup_start": 1, "payoff": "x"},
                                  audio_cues=[{"t": 1, "kind": "music"}, {"t": 2, "kind": "shout", "desc": "hey"}]))
    assert "funny_score" not in str(out) and "recap_worthy" not in out and "importance" not in out
    assert out["visual_events"] == [{"t": 1.0, "type": "win", "desc": "ok"}]
    assert out["key_moment"] is None
    assert out["audio_cues"] == [{"t": 2.0, "kind": "shout", "desc": "hey"}]


def test_transcript_lines_and_prompt():
    lines = gemini.transcript_lines({"turns": [{"speaker": "speaker_0", "start": 1.26, "end": 2, "text": "Hallo"}]})
    assert lines == ["[1.3s] speaker_0: Hallo"]
    prompt = gemini.build_prompt("T", None, 12, lines, {"note": "Ana = Anakin", "terms": ["Kasten"]})
    assert "Game: unknown" in prompt and "Ana = Anakin" in prompt and "Kasten" in prompt and lines[0] in prompt
    assert "funny_score" not in prompt


def test_transcript_lines_mark_unsure_words_from_the_word_list():
    words = [{"text": "Du", "start": 1.0, "end": 1.2, "speaker": "speaker_0", "logprob": -0.01},
             {"text": "Mongo", "start": 1.3, "end": 1.6, "speaker": "speaker_0", "logprob": -1.4},
             {"text": "Ja", "start": 2.0, "end": 2.2, "speaker": "speaker_1"}]
    assert gemini.transcript_lines({"turns": [], "words": words}) == [
        "[1.0s] speaker_0: Du Mongo(?)", "[2.0s] speaker_1: Ja"]
    assert "marked (?)" in gemini.build_prompt("T", None, 12, [], {"note": "", "terms": []})


def test_prompt_asks_for_german_text_but_english_keys_and_types():
    prompt = gemini.build_prompt("T", "Game", 12, [], {"note": "", "terms": []})
    assert "Write every text value" in prompt and "in German" in prompt
    assert "even when the players speak English" in prompt
    assert '"type": "death|fail|glitch|win|kill|clutch|reaction|other"' in prompt  # enums stay English
    assert "German is fine" not in prompt


# --- through HTTP with a fake client ---------------------------------------

def test_gemini_waits_for_scribe(app, admin_client, upload_clip, enrichment_keys, gemini_client, scribe_client):
    vid = upload_clip("waits")
    scribe_client.error = "boom"
    run_enrichment(app)
    steps = clip_context(admin_client, vid)["steps"]
    assert steps["scribe"]["status"] == "failed"
    assert steps["gemini"]["status"] == "pending"
    assert gemini_client.calls == []


def test_context_shows_visual_and_gemini_cues(app, admin_client, upload_clip, enrichment_keys, gemini_client):
    vid = upload_clip("visual")
    run_enrichment(app)
    mark_reviewed(app, admin_client, vid)
    c = clip_context(admin_client, vid)
    assert c["steps"]["gemini"]["status"] == "done"
    assert c["visual"]["summary"] == "Ana wins the round."
    assert c["visual"]["visual_events"][0]["type"] == "win"
    assert c["visual"]["key_moment"] == {"setup_start": 0.0, "payoff": 0.5, "reaction_end": 0.9}
    assert c["visual"]["hud"] == "score 1-0"
    assert {"t": 0.6, "source": "gemini", "kind": "cheer", "desc": "cheering"} in c["audio_cues"]


def test_visual_is_empty_before_gemini_ran(admin_client, upload_clip, enrichment_keys):
    assert clip_context(admin_client, upload_clip("early"))["visual"] == {}


def test_fake_receives_transcript_and_lore(app, admin_client, upload_clip, enrichment_keys, gemini_client):
    assert admin_client.put("/api/admin/group-lore", json={"note": "Ana ist der Chaot", "terms": ["Kasten"]}
                            ).status_code == 200
    vid = upload_clip("lorey")
    run_enrichment(app)
    mark_reviewed(app, admin_client, vid)
    prompt = gemini_client.calls[0]["prompt"]
    assert gemini_client.calls[0]["proxy_exists"]
    assert "Title: lorey" in prompt and "Ana ist der Chaot" in prompt and "Kasten" in prompt
    assert "[0.1s] speaker_0: hallo" in prompt
    assert clip_context(admin_client, vid)["steps"]["gemini"]["lore_hash"]


def test_empty_lore_still_runs_and_editing_lore_is_not_stale(app, admin_client, upload_clip, enrichment_keys, gemini_client):
    vid = upload_clip("nolore")
    run_enrichment(app)
    mark_reviewed(app, admin_client, vid)
    step = clip_context(admin_client, vid)["steps"]["gemini"]
    assert step["status"] == "done" and not step["lore_hash"]
    admin_client.put("/api/admin/group-lore", json={"note": "new", "terms": []})
    assert clip_context(admin_client, vid)["steps"]["gemini"]["stale"] is False


def test_rerunning_scribe_resets_gemini(app, admin_client, upload_clip, enrichment_keys, gemini_client):
    vid = upload_clip("again")
    run_enrichment(app)
    mark_reviewed(app, admin_client, vid)
    assert admin_client.post("/api/admin/enrichment/rerun", json={"step": "scribe", "video_ids": [vid]}
                             ).get_json()["count"] == 3  # scribe, embed, gemini
    steps = clip_context(admin_client, vid)["steps"]
    assert steps["gemini"]["status"] == "pending"
    run_enrichment(app)
    assert len(gemini_client.calls) == 2


def test_bad_reply_fails_the_step_after_retries(app, admin_client, upload_clip, enrichment_keys, gemini_client):
    vid = upload_clip("bad")
    gemini_client.reply = {"choices": [{"message": {"content": ""}}]}
    run_enrichment(app)
    mark_reviewed(app, admin_client, vid)
    step = clip_context(admin_client, vid)["steps"]["gemini"]
    assert step["status"] == "failed" and "empty" in step["error"]
    assert clip_context(admin_client, vid)["visual"] == {}
