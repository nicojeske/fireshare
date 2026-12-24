"""Speakers and Voice Profiles: embed step (fake embedder), suggestions, confirmation,
Scribe re-run carry-over, cleanup. Everything goes through HTTP; only Scribe and the
embedder are faked."""
import json
import math
import sys

import pytest

from fireshare.speakers.overlap import best_match, overlap_fraction
from conftest import TWO, clip_context, confirm_speaker, run_enrichment, speakers_of, teach


PERSONS = "/api/admin/persons"
SPK = "/api/clips/{}/speakers"
SPK_ONE = "/api/clips/{}/speakers/{}"


def w(text, start, end, speaker):
    return {"text": text, "type": "word", "start": start, "end": end, "speaker_id": speaker}


def unit(cos):
    """A 4-dim vector whose cosine with [1, 0, 0, 0] is `cos`."""
    return [cos, math.sqrt(1 - cos * cos), 0.0, 0.0]




def test_embed_runs_after_scribe_with_each_speakers_spans(app, enriched, embedder, admin_client):
    vid = enriched("a", TWO, {})
    steps = clip_context(admin_client, vid)["steps"]
    assert steps["scribe"]["status"] == "done" and steps["embed"]["status"] == "done"
    assert embedder.calls[0]["labels"] == ["speaker_0", "speaker_1"] and embedder.calls[0]["wav_exists"]
    assert embedder.calls[0]["spans"]["speaker_1"] == [(2.0, 4.0)]
    assert set(speakers_of(admin_client, vid)) == {"speaker_0", "speaker_1"}


def test_embed_waits_for_scribe(app, admin_client, upload_clip, enrichment_keys, scribe_client, embedder):
    scribe_client.error = "boom"
    vid = upload_clip("a")
    run_enrichment(app)
    steps = clip_context(admin_client, vid)["steps"]
    assert steps["scribe"]["status"] == "failed" and steps["embed"]["status"] == "pending"
    assert embedder.calls == []


def test_suggestion_with_score_at_cutoff_and_anonymous_below(enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    teach(admin_client, a, "speaker_0", ana["id"])
    b = enriched("b", TWO, {"speaker_0": unit(0.36), "speaker_1": unit(0.34)})
    s = speakers_of(admin_client, b)
    assert (s["speaker_0"]["status"], s["speaker_0"]["name"], s["speaker_0"]["score"]) == ("suggested", "ana", 0.36)
    assert s["speaker_0"]["person_id"] == ana["id"]
    assert (s["speaker_1"]["status"], s["speaker_1"]["name"], s["speaker_1"]["score"]) == ("anonymous", None, None)
    assert s["speaker_0"]["has_voice"] and s["speaker_1"]["has_voice"]  # a row with an embedding: a miss, not "new"


def test_candidates_are_person_tags_and_recorder_else_everyone_with_a_profile(enriched, admin_client, person):
    ana, ben = person("ana"), person("ben")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0], "speaker_1": [0, 1, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    teach(admin_client, a, "speaker_1", ben["id"])

    # no person tag, no Recorder: all Persons with a profile compete, the best wins
    c = enriched("c", TWO, {"speaker_0": [0.9, 0.1, 0, 0], "speaker_1": [0.1, 0.9, 0, 0]})
    s = speakers_of(admin_client, c)
    assert (s["speaker_0"]["name"], s["speaker_1"]["name"]) == ("ana", "ben")

    # tagged ben only: ana is no candidate, so a voice like ana's stays anonymous
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0], "speaker_1": [0.1, 0.9, 0, 0]})
    assert admin_client.post(f"/api/videos/{b}/tags", json={"tag_id": ben["tag"]}).status_code in (200, 201)
    s = speakers_of(admin_client, b)
    assert s["speaker_0"]["status"] == "anonymous"
    assert s["speaker_1"]["name"] == "ben"


def test_reviewing_one_clip_changes_suggestions_on_another_without_rerun(enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0]})
    assert speakers_of(admin_client, b)["speaker_0"]["status"] == "anonymous"
    teach(admin_client, a, "speaker_0", ana["id"])
    assert speakers_of(admin_client, b)["speaker_0"]["name"] == "ana"
    teach(admin_client, a, "speaker_0", None)  # cleared and reviewed again: the sample is gone
    assert speakers_of(admin_client, b)["speaker_0"]["status"] == "anonymous"


def test_confirm_change_clear(enriched, admin_client, person):
    ana, ben = person("ana"), person("ben")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    r = confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    assert r.get_json() == {"label": "speaker_0", "name": "ana", "person_id": ana["id"],
                            "status": "confirmed", "score": None, "has_voice": True, "correction": None, "previous_saved_by": None}
    assert confirm_speaker(admin_client, a, "speaker_0", ben["id"]).get_json()["name"] == "ben"
    assert speakers_of(admin_client, a)["speaker_0"]["status"] == "confirmed"
    cleared = confirm_speaker(admin_client, a, "speaker_0", None).get_json()
    assert cleared["status"] == "anonymous" and cleared["person_id"] is None
    assert confirm_speaker(admin_client, a, "speaker_0", 9999).status_code == 404
    assert confirm_speaker(admin_client, a, "speaker_9", ana["id"]).status_code == 404
    assert confirm_speaker(admin_client, "nosuchclip", "speaker_0", ana["id"]).status_code == 404


def test_listing_gives_views_and_persons(enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {})
    body = admin_client.get(SPK.format(a)).get_json()
    assert [s["label"] for s in body["speakers"]] == ["speaker_0", "speaker_1"]
    assert body["persons"] == [{"id": ana["id"], "name": "ana"}]


def test_permissions(app, enriched, client, person):
    ana = person("ana")
    a = enriched("a", TWO, {})
    assert confirm_speaker(client, a, "speaker_0", ana["id"]).status_code == 401
    assert client.get(SPK.format(a)).status_code == 401

    from werkzeug.security import generate_password_hash
    from fireshare import db
    from fireshare.models import User
    with app.app_context():
        for name, perms in (("editor", ["edit_any"]), ("viewer", ["view_private"]), ("owner", ["edit_own"])):
            db.session.add(User(username=name, admin=False, permissions=json.dumps(perms),
                                password=generate_password_hash("pw-" + name, method="pbkdf2:sha256")))
        db.session.commit()
    editor, viewer, owner = app.test_client(), app.test_client(), app.test_client()
    for c, n in ((editor, "editor"), (viewer, "viewer"), (owner, "owner")):
        assert c.post("/api/login", json={"username": n, "password": "pw-" + n}).status_code == 200
    assert confirm_speaker(editor, a, "speaker_0", ana["id"]).status_code == 200
    assert confirm_speaker(viewer, a, "speaker_0", ana["id"]).status_code == 403  # may not review
    # edit_own covers only the user's own uploads
    assert confirm_speaker(owner, a, "speaker_0", ana["id"]).status_code == 403


def test_edit_own_user_may_confirm_on_own_upload(app, admin_client, enrichment_keys, scribe_client, person, make_clip):
    from werkzeug.security import generate_password_hash
    from fireshare import db
    from fireshare.models import User
    with app.app_context():
        db.session.add(User(username="owner", admin=False, permissions=json.dumps(["upload", "edit_own"]),
                            password=generate_password_hash("pw", method="pbkdf2:sha256")))
        db.session.commit()
    owner = app.test_client()
    assert owner.post("/api/login", json={"username": "owner", "password": "pw"}).status_code == 200
    scribe_client.reply = {"words": TWO}
    with make_clip("own.mp4", color="green", freq=777).open("rb") as f:
        assert owner.post("/api/upload", data={"file": (f, "own.mp4")},
                          content_type="multipart/form-data").status_code == 201
    run_enrichment(app)
    vid = next(v["video_id"] for v in admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"])
    ana = person("ana")
    assert confirm_speaker(owner, vid, "speaker_0", ana["id"]).status_code == 200


def test_two_speakers_may_be_the_same_person(enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {})
    assert confirm_speaker(admin_client, a, "speaker_0", ana["id"]).status_code == 200
    assert confirm_speaker(admin_client, a, "speaker_1", ana["id"]).status_code == 200
    assert {s["name"] for s in speakers_of(admin_client, a).values()} == {"ana"}


def _rerun(app, admin_client, vid, words, scribe_client):
    scribe_client.reply = {"words": words}
    assert admin_client.post("/api/admin/enrichment/rerun",
                             json={"step": "scribe", "video_ids": [vid]}).status_code == 200
    run_enrichment(app)


def test_scribe_rerun_carries_confirmation_over_at_50_percent_overlap(
        app, enriched, admin_client, person, scribe_client, embedder):
    ana, ben = person("ana"), person("ben")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0], "speaker_1": [0, 1, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    teach(admin_client, a, "speaker_1", ben["id"])
    # labels swap: new speaker_0 is old speaker_1's speech (100%); new speaker_1 has 1 of
    # 5 seconds inside old speaker_0 (20%) -> confirmation dropped
    new = [w("x", 2.0, 3.0, "speaker_0"), w("y", 3.0, 4.0, "speaker_0"),
           w("z", 0.0, 1.0, "speaker_1"), w("q", 5.0, 9.0, "speaker_1")]
    embedder.vectors = {"speaker_0": [0, 1, 0, 0], "speaker_1": [0, 0, 1, 0]}
    _rerun(app, admin_client, a, new, scribe_client)
    s = speakers_of(admin_client, a)
    assert (s["speaker_0"]["status"], s["speaker_0"]["name"]) == ("confirmed", "ben")
    assert s["speaker_1"]["status"] == "anonymous"
    # the clip is reviewed, so the rebuilt Speakers teach again: ana's sample went with the old
    # Speaker (her confirmation was not carried over), ben's is re-learned from the new speaker_0
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0], "speaker_1": [0, 1, 0, 0]})
    s = speakers_of(admin_client, b)
    assert (s["speaker_0"]["status"], s["speaker_1"]["status"]) == ("anonymous", "suggested")
    assert s["speaker_1"]["name"] == "ben"


def test_confirmed_name_survives_a_scribe_rerun_before_embed_has_run(
        app, enriched, admin_client, person, scribe_client, embedder, monkeypatch):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])

    def broken(*args, **kwargs):
        raise RuntimeError("embedder down")
    monkeypatch.setattr(embedder, "embed", broken)
    _rerun(app, admin_client, a, TWO, scribe_client)  # scribe done, embed failing
    steps = clip_context(admin_client, a)["steps"]
    assert steps["scribe"]["status"] == "done" and steps["embed"]["status"] == "failed"
    assert (speakers_of(admin_client, a)["speaker_0"]["status"], speakers_of(admin_client, a)["speaker_0"]["name"]) == (
        "confirmed", "ana")
    clip_page = admin_client.get(SPK.format(a)).get_json()["speakers"]
    assert {s["label"]: s["name"] for s in clip_page}["speaker_0"] == "ana"


def test_rerun_exactly_50_percent_inherits_just_below_does_not(app, enriched, admin_client, person, scribe_client):
    ana = person("ana")
    a = enriched("a", [w("a", 0.0, 4.0, "speaker_0")], {})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    _rerun(app, admin_client, a, [w("a", 2.0, 6.0, "speaker_0")], scribe_client)  # 2 of 4 s inside
    assert speakers_of(admin_client, a)["speaker_0"]["status"] == "confirmed"
    _rerun(app, admin_client, a, [w("a", 5.0, 9.0, "speaker_0")], scribe_client)  # 1 of 4 s inside old (2-6)
    assert speakers_of(admin_client, a)["speaker_0"]["status"] != "confirmed"


def test_a_carried_over_person_teaches_again_only_at_the_next_review(app, enriched, admin_client, person,
                                                                     scribe_client):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    teach(admin_client, a, "speaker_0", ana["id"])
    _rerun(app, admin_client, a, TWO, scribe_client)
    assert speakers_of(admin_client, a)["speaker_0"]["status"] == "confirmed"
    assert admin_client.put(f"/api/clips/{a}/reviewed").status_code == 200
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0]})
    assert speakers_of(admin_client, b)["speaker_0"]["name"] == "ana"
    teach(admin_client, a, "speaker_0", None)
    c = enriched("c", TWO, {"speaker_0": [1, 0, 0, 0]})
    assert speakers_of(admin_client, c)["speaker_0"]["status"] == "anonymous"


def test_deleting_a_clip_removes_its_speakers_and_voice_samples(enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0]})
    teach(admin_client, a, "speaker_0", ana["id"])
    assert speakers_of(admin_client, b)["speaker_0"]["name"] == "ana"
    assert admin_client.delete(f"/api/video/delete/{a}").status_code == 200
    assert speakers_of(admin_client, b)["speaker_0"]["status"] == "anonymous"
    assert admin_client.get(SPK.format(a)).status_code == 404


def test_admin_database_reset_clears_enrichment_speakers_samples_and_raw_files(
        app, enriched, admin_client, person, tmp_path):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    teach(admin_client, a, "speaker_0", ana["id"])
    assert (tmp_path / "data" / "enrichment" / a).exists()
    resp = admin_client.post("/api/admin/reset-database", json={"options": {"videos": True}})
    assert resp.status_code == 200
    assert not (tmp_path / "data" / "enrichment" / a).exists()
    steps = admin_client.get("/api/admin/enrichment").get_json()["steps"]
    assert sum(s[k] for s in steps for k in ("done", "pending", "running", "failed")) == 0
    # the voice sample taken from the wiped clip is gone, so nobody is suggested on a new clip
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0]})
    assert speakers_of(admin_client, b)["speaker_0"]["status"] == "anonymous"


def test_deleting_a_person_takes_their_samples_and_confirmations(enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    teach(admin_client, a, "speaker_0", ana["id"])
    assert admin_client.delete(f"{PERSONS}/{ana['tag']}").status_code == 204
    assert speakers_of(admin_client, a)["speaker_0"]["status"] == "anonymous"
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0]})
    assert speakers_of(admin_client, b)["speaker_0"]["status"] == "anonymous"


def test_no_speech_clip_has_no_speakers(enriched, admin_client, embedder):
    a = enriched("a", [], {})
    assert clip_context(admin_client, a)["steps"]["embed"]["status"] == "done"
    assert clip_context(admin_client, a)["transcript"]["speakers"] == [] and embedder.calls == []


def test_real_model_is_not_imported_by_the_app():
    assert "torch" not in sys.modules and "speechbrain" not in sys.modules


def test_overlap_matching():
    assert overlap_fraction([(0, 4)], [(2, 10)]) == 0.5
    assert overlap_fraction([(0, 4)], [(3, 10)]) == 0.25
    assert overlap_fraction([], [(0, 1)]) == 0.0
    assert best_match([(0, 4)], {"a": [(2, 6)], "b": [(0, 3)]}) == "b"
    assert best_match([(0, 4)], {"a": [(3, 6)]}) is None
    assert best_match([(0, 4)], {"a": [(2, 6)]}) == "a"  # exactly 50% counts
    assert best_match([(0, 4)], {"a": [(3, 6)]}, threshold=0.25) == "a"


def test_real_embedder_keeps_model_caches_in_the_data_dir(app, monkeypatch):
    """The image's app user has no writable home: model downloads must land under the data dir."""
    import types
    from pathlib import Path
    from fireshare.enrichment.steps.embed import EcapaEmbedder

    for var in ("HF_HOME", "TORCH_HOME", "XDG_CACHE_HOME"):
        monkeypatch.setenv(var, "unset-me")  # records the original value so teardown restores it
        monkeypatch.delenv(var)
    monkeypatch.setenv("HOME", "/nonexistent-home")
    loaded = {}

    class EncoderClassifier:
        @staticmethod
        def from_hparams(source, savedir, run_opts):
            loaded.update(savedir=savedir, hf_home=__import__("os").environ.get("HF_HOME"))
            return object()

    fake_torch = types.ModuleType("torch")
    fake_torch.set_num_threads = lambda n: None
    speaker = types.ModuleType("speechbrain.inference.speaker")
    speaker.EncoderClassifier = EncoderClassifier
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "speechbrain", types.ModuleType("speechbrain"))
    monkeypatch.setitem(sys.modules, "speechbrain.inference", types.ModuleType("speechbrain.inference"))
    monkeypatch.setitem(sys.modules, "speechbrain.inference.speaker", speaker)

    with app.app_context():
        data = Path(app.config["PATHS"]["data"])
        EcapaEmbedder()._load()
        env = __import__("os").environ
        for var in ("HF_HOME", "TORCH_HOME", "XDG_CACHE_HOME"):
            assert Path(env[var]).is_relative_to(data), var
    assert loaded["hf_home"] and Path(loaded["hf_home"]).is_relative_to(data)
    assert Path(loaded["savedir"]).is_relative_to(data)
