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
             {"text": "Ja", "start": 2.0, "end": 2.2, "speaker": "speaker_1"},
             {"text": "Bongo", "start": 2.3, "end": 2.5, "speaker": "speaker_1", "unsure": True}]
    assert gemini.transcript_lines({"turns": [], "words": words}) == [
        "[1.0s] speaker_0: Du Mongo(?)", "[2.0s] speaker_1: Ja Bongo(?)"]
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


# --- re-run at Mark reviewed only when the Transcript changed -------------------

REVIEWED = "/api/clips/{}/reviewed"
CORRECTION = "/api/clips/{}/correction"


def _corrected_words(text="Drei"):
    return [{"text": t, "start": float(i), "end": float(i + 1), "speaker": "speaker_0" if i < 2 else "speaker_1"}
            for i, t in enumerate(["eins", "zwei", text, "vier"])]


def _save(client, vid, words, extends=None):
    resp = client.put(CORRECTION.format(vid), json={"extends": extends, "words": words, "persons": {}})
    assert resp.status_code in (200, 201)
    return resp.get_json()["id"]


def _gemini_ran_once(enriched, app, admin_client):
    from conftest import TWO
    vid = enriched("rr", TWO, {})
    mark_reviewed(app, admin_client, vid)
    return vid


def test_mark_reviewed_after_a_word_change_reruns_gemini_once_on_the_corrected_transcript(
        app, enriched, admin_client, gemini_client):
    vid = _gemini_ran_once(enriched, app, admin_client)
    assert len(gemini_client.calls) == 1
    _save(admin_client, vid, _corrected_words())
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 2
    assert "speaker_1: Drei vier" in gemini_client.calls[1]["prompt"]
    run_enrichment(app)
    assert len(gemini_client.calls) == 2


def test_mark_reviewed_with_an_unchanged_transcript_does_not_rerun_gemini(app, enriched, admin_client, gemini_client):
    vid = _gemini_ran_once(enriched, app, admin_client)
    assert admin_client.delete(REVIEWED.format(vid)).status_code == 200
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 1


def test_a_save_that_changes_no_word_and_a_revert_to_the_read_transcript_do_not_rerun(
        app, enriched, admin_client, gemini_client):
    vid = _gemini_ran_once(enriched, app, admin_client)
    cid = _save(admin_client, vid, _corrected_words("drei"))  # same words as Scribe's
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 1
    _save(admin_client, vid, _corrected_words(), extends=cid)
    assert admin_client.delete(CORRECTION.format(vid)).status_code == 204  # back to what gemini read
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 1


def test_naming_speakers_only_does_not_rerun_gemini(app, enriched, admin_client, gemini_client, person):
    vid = _gemini_ran_once(enriched, app, admin_client)
    ana = person("ana")
    assert admin_client.put(f"/api/clips/{vid}/speakers/speaker_0", json={"person_id": ana["id"]}).status_code == 200
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 1


def test_clip_context_keeps_serving_the_earlier_gemini_output_while_awaiting_review_and_rerunning(
        app, enriched, admin_client, gemini_client):
    vid = _gemini_ran_once(enriched, app, admin_client)
    _save(admin_client, vid, _corrected_words())
    c = clip_context(admin_client, vid)
    assert c["review"]["state"] == "awaiting_review"
    assert c["visual"]["summary"] == "Ana wins the round."
    gemini_client.reply = gemini_reply({"summary": "Second take.", "visual_summary": "x"})
    assert admin_client.put(REVIEWED.format(vid)).status_code == 200  # released, re-run not yet run
    assert clip_context(admin_client, vid)["steps"]["gemini"]["status"] == "pending"
    assert clip_context(admin_client, vid)["visual"]["summary"] == "Ana wins the round."
    run_enrichment(app)
    assert clip_context(admin_client, vid)["visual"]["summary"] == "Second take."


def test_a_clip_that_gemini_read_before_fingerprints_existed_counts_scribes_transcript_as_read(
        app, enriched, admin_client, gemini_client):
    from fireshare import db
    from fireshare.enrichment.models import EnrichmentStep
    vid = _gemini_ran_once(enriched, app, admin_client)
    with app.app_context():
        EnrichmentStep.query.filter_by(video_id=vid, step="gemini").update({"transcript_hash": None})
        db.session.commit()
    admin_client.delete(REVIEWED.format(vid))
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 1
    _save(admin_client, vid, _corrected_words())
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 2


def test_the_gemini_step_records_a_transcript_fingerprint(app, enriched, admin_client):
    vid = _gemini_ran_once(enriched, app, admin_client)
    first = clip_context(admin_client, vid)["steps"]["gemini"]["transcript_hash"]
    assert first
    _save(admin_client, vid, _corrected_words())
    mark_reviewed(app, admin_client, vid)
    assert clip_context(admin_client, vid)["steps"]["gemini"]["transcript_hash"] not in (None, first)


def test_gemini_audio_cues_stay_served_while_it_reruns(app, enriched, admin_client, gemini_client):
    vid = _gemini_ran_once(enriched, app, admin_client)
    _save(admin_client, vid, _corrected_words())
    assert admin_client.put(REVIEWED.format(vid)).status_code == 200
    assert clip_context(admin_client, vid)["steps"]["gemini"]["status"] == "pending"
    assert {"t": 0.6, "source": "gemini", "kind": "cheer", "desc": "cheering"} in clip_context(admin_client, vid)["audio_cues"]


def test_a_transcript_edited_while_gemini_runs_gets_one_more_run_once_reviewed(
        app, enriched, admin_client, gemini_client):
    import threading
    from conftest import TWO
    vid = enriched("race", TWO, {})
    assert admin_client.put(REVIEWED.format(vid)).status_code == 200  # releases gemini
    complete, edited = gemini_client.complete, []

    def edit_and_review_mid_run():
        _save(admin_client, vid, _corrected_words())
        assert admin_client.put(REVIEWED.format(vid)).status_code == 200

    def complete_with_a_concurrent_edit(proxy_path, prompt):
        if not edited:  # the first run only: a person edits and reviews while it reads the old Transcript
            edited.append(1)
            t = threading.Thread(target=edit_and_review_mid_run)
            t.start()
            t.join()
        return complete(proxy_path, prompt)

    gemini_client.complete = complete_with_a_concurrent_edit
    run_enrichment(app)
    assert len(gemini_client.calls) == 2
    assert "speaker_1: drei vier" in gemini_client.calls[0]["prompt"]
    assert "speaker_1: Drei vier" in gemini_client.calls[1]["prompt"]
    assert clip_context(admin_client, vid)["steps"]["gemini"]["status"] == "done"
    run_enrichment(app)
    assert len(gemini_client.calls) == 2
