"""Review state and the gemini gate: every new clip waits for a person to review its
Transcript before gemini runs. Everything goes through HTTP and the runner; only Scribe,
the embedder and Gemini are faked."""
import pytest
from conftest import TWO, run_enrichment

CONTEXT = "/api/clips/{}/context"  # the session read path


def context(client, vid):
    return client.get(CONTEXT.format(vid)).get_json()


def review(client, vid):
    return context(client, vid)["review"]


def statuses(client, vid):
    return {step: s["status"] for step, s in context(client, vid)["steps"].items()}


def test_a_new_clip_with_speech_waits_for_review_before_gemini(enriched, admin_client, gemini_client):
    vid = enriched("a", TWO, {})
    assert review(admin_client, vid)["state"] == "awaiting_review"
    assert statuses(admin_client, vid) == {"ebur128": "done", "scribe": "done", "embed": "done",
                                           "gemini": "pending"}
    assert gemini_client.calls == []


REVIEWED = "/api/clips/{}/reviewed"


def test_mark_reviewed_releases_gemini_and_records_who_and_when(app, enriched, admin_client, gemini_client):
    vid = enriched("a", TWO, {})
    resp = admin_client.put(REVIEWED.format(vid))
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["state"] == "reviewed" and body["by"]["username"] == "admin"
    assert body["at"] and body["automatic"] is False
    assert review(admin_client, vid) == body
    run_enrichment(app)
    assert len(gemini_client.calls) == 1
    assert statuses(admin_client, vid)["gemini"] == "done"


def test_unmark_reviewed_sets_awaiting_review_again(enriched, admin_client):
    vid = enriched("a", TWO, {})
    admin_client.put(REVIEWED.format(vid))
    resp = admin_client.delete(REVIEWED.format(vid))
    assert resp.status_code == 200
    assert resp.get_json()["state"] == "awaiting_review"
    assert review(admin_client, vid)["state"] == "awaiting_review"


def test_an_empty_transcript_is_skipped_automatically_and_gemini_runs(enriched, admin_client, gemini_client):
    vid = enriched("silent", [], {})
    r = review(admin_client, vid)
    assert (r["state"], r["by"], r["automatic"]) == ("skipped", None, True) and r["at"]
    assert statuses(admin_client, vid)["gemini"] == "done"
    assert len(gemini_client.calls) == 1


def test_a_failed_scribe_gives_no_review_state_until_retried(app, upload_clip, enrichment_keys, scribe_client,
                                                            admin_client, gemini_client):
    scribe_client.error = "scribe down"
    vid = upload_clip("a")
    run_enrichment(app)
    assert statuses(admin_client, vid)["scribe"] == "failed"
    assert review(admin_client, vid)["state"] is None

    scribe_client.error = None
    scribe_client.reply = {"language_code": "deu", "words": TWO}
    assert admin_client.post("/api/admin/enrichment/retry-failed", json={"step": "scribe"}).status_code == 200
    run_enrichment(app)
    assert review(admin_client, vid)["state"] == "awaiting_review"
    assert statuses(admin_client, vid)["gemini"] == "pending" and gemini_client.calls == []


def test_clips_that_existed_before_the_gate_are_never_held(app, upload_clip, scribe_client, admin_client,
                                                          gemini_client, monkeypatch):
    vid = upload_clip("old")  # Enrichment off: the clip came in before any gate
    monkeypatch.setenv("ELEVENLABS_API_KEY", "x")
    monkeypatch.setenv("OPENROUTER_API_KEY", "y")
    scribe_client.reply = {"language_code": "deu", "words": TWO}
    assert admin_client.post("/api/admin/enrichment/backfill").status_code == 200
    run_enrichment(app)
    assert statuses(admin_client, vid)["gemini"] == "done"
    assert review(admin_client, vid)["state"] is None

    assert admin_client.put(REVIEWED.format(vid)).get_json()["state"] == "reviewed"
    assert review(admin_client, vid)["state"] == "reviewed"


CORRECTION = "/api/clips/{}/correction"
WORDS = [{"text": "Eins", "start": 0.0, "end": 1.0, "speaker": "speaker_0"}]


def save(client, vid):
    return client.put(CORRECTION.format(vid), json={"extends": None, "words": WORDS, "persons": {}})


def test_a_save_on_a_reviewed_or_skipped_clip_sets_awaiting_review(app, enriched, admin_client):
    reviewed = enriched("a", TWO, {})
    admin_client.put(REVIEWED.format(reviewed))
    skipped = enriched("silent", [], {})
    for vid in (reviewed, skipped):
        assert save(admin_client, vid).status_code in (200, 201)
        r = review(admin_client, vid)
        assert (r["state"], r["by"]["username"], r["automatic"]) == ("awaiting_review", "admin", False)
        assert r["saved_by"]["username"] == "admin" and r["saved_at"]


def test_naming_a_speaker_on_a_reviewed_clip_sets_awaiting_review(enriched, admin_client, person):
    vid = enriched("a", TWO, {})
    admin_client.put(REVIEWED.format(vid))
    ana = person("ana")
    assert admin_client.put(f"/api/clips/{vid}/speakers/speaker_0", json={"person_id": ana["id"]}).status_code == 200
    assert review(admin_client, vid)["state"] == "awaiting_review"


def test_naming_a_speaker_on_a_reviewed_corrected_clip_sets_awaiting_review(enriched, admin_client, person):
    vid = enriched("a", TWO, {})
    save(admin_client, vid)
    admin_client.put(REVIEWED.format(vid))
    ana = person("ana")
    assert admin_client.put(f"/api/clips/{vid}/speakers/speaker_0", json={"person_id": ana["id"]}).status_code == 200
    assert review(admin_client, vid)["state"] == "awaiting_review"


def test_revert_to_scribe_sets_awaiting_review(enriched, admin_client):
    vid = enriched("a", TWO, {})
    save(admin_client, vid)
    admin_client.put(REVIEWED.format(vid))
    assert admin_client.delete(CORRECTION.format(vid)).status_code == 204
    r = review(admin_client, vid)
    assert r["state"] == "awaiting_review" and r["saved_by"] is None


def test_the_library_api_serves_the_review_section(enriched, admin_client, client, mint):
    from conftest import CLIP_CONTEXT_URL, bearer
    vid = enriched("a", TWO, {})
    admin_client.put(REVIEWED.format(vid))
    ctx = client.get(CLIP_CONTEXT_URL.format(vid), headers=bearer(mint()["secret"])).get_json()
    assert ctx["review"] == review(admin_client, vid)
    assert ctx["review"]["state"] == "reviewed"


CONTRIBUTOR = ("view_private", "upload", "edit_own")


def test_mark_and_unmark_need_the_review_right(app, enriched, admin_client, client, make_clip,
                                               scribe_client):
    from test_corrections import editor_client, upload_as
    others = enriched("others", TWO, {})
    contributor = editor_client(app, "contributor", CONTRIBUTOR)
    curator = editor_client(app, "curator", CONTRIBUTOR + ("edit_any",))
    own = upload_as(app, contributor, make_clip, scribe_client, "own")

    assert client.put(REVIEWED.format(others)).status_code == 401
    assert client.delete(REVIEWED.format(others)).status_code == 401
    for refused in (editor_client(app, "viewer", ("view_private",)),
                    editor_client(app, "own-only", ("edit_own",))):  # someone else's clip
        assert refused.put(REVIEWED.format(others)).status_code == 403
        assert refused.delete(REVIEWED.format(others)).status_code == 403
    assert review(admin_client, others)["state"] == "awaiting_review"

    for allowed, vid in ((contributor, own), (contributor, others), (curator, others), (admin_client, others)):
        assert allowed.put(REVIEWED.format(vid)).status_code == 200
        assert allowed.delete(REVIEWED.format(vid)).status_code == 200
    assert admin_client.put(REVIEWED.format("nosuchclip")).status_code == 404
    assert admin_client.delete(REVIEWED.format("nosuchclip")).status_code == 404


SKIP = "/api/clips/{}/skipped"
SETTINGS = "/api/admin/enrichment/settings"


def test_skip_review_by_an_admin_records_account_and_releases_gemini(app, enriched, admin_client, gemini_client):
    vid = enriched("a", TWO, {})
    resp = admin_client.put(SKIP.format(vid))
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["state"] == "skipped" and body["by"]["username"] == "admin"
    assert body["at"] and body["automatic"] is False
    run_enrichment(app)
    assert statuses(admin_client, vid)["gemini"] == "done"


def test_skip_review_is_admin_only_session_only(enriched, admin_client, user_client, client, mint):
    from conftest import bearer
    vid = enriched("a", TWO, {})
    assert client.put(SKIP.format(vid)).status_code == 401
    assert client.put(SKIP.format(vid), headers=bearer(mint()["secret"])).status_code == 401
    assert user_client.put(SKIP.format(vid)).status_code == 403
    assert admin_client.put(SKIP.format("nope")).status_code == 404
    assert review(admin_client, vid)["state"] == "awaiting_review"


def test_the_hold_setting_is_on_by_default_and_admin_only(admin_client, user_client, client):
    assert admin_client.get("/api/admin/enrichment").get_json()["hold_gemini_until_reviewed"] is True
    assert client.put(SETTINGS, json={"hold_gemini_until_reviewed": False}).status_code == 401
    assert user_client.put(SETTINGS, json={"hold_gemini_until_reviewed": False}).status_code == 403
    assert admin_client.put(SETTINGS, json={"hold_gemini_until_reviewed": "x"}).status_code == 400
    resp = admin_client.put(SETTINGS, json={"hold_gemini_until_reviewed": False})
    assert resp.status_code == 200 and resp.get_json()["hold_gemini_until_reviewed"] is False
    assert admin_client.get("/api/admin/enrichment").get_json()["hold_gemini_until_reviewed"] is False


def test_turning_the_setting_off_releases_held_clips_which_keep_their_state(app, enriched, admin_client,
                                                                             gemini_client):
    vid = enriched("a", TWO, {})
    assert gemini_client.calls == []
    admin_client.put(SETTINGS, json={"hold_gemini_until_reviewed": False})
    run_enrichment(app)
    assert statuses(admin_client, vid)["gemini"] == "done"
    assert review(admin_client, vid)["state"] == "awaiting_review"


def test_with_the_setting_off_new_clips_are_not_held(app, admin_client, upload_clip, enrichment_keys,
                                                     scribe_client, embedder, gemini_client):
    admin_client.put(SETTINGS, json={"hold_gemini_until_reviewed": False})
    vid = upload_clip("a")
    run_enrichment(app)
    assert review(admin_client, vid)["state"] is None
    assert statuses(admin_client, vid)["gemini"] == "done"


QUEUE = "/api/clips/awaiting-review"


def test_the_queue_lists_exactly_the_awaiting_clips_the_user_may_review(app, enriched, admin_client, user_client,
                                                                        client):
    from test_corrections import editor_client
    from test_api_token_routes import give_clip_to
    from fireshare.models import User
    others = enriched("others", TWO, {})
    viewer = editor_client(app, "viewer", ("view_private",))
    own_only = editor_client(app, "own-only", ("edit_own",))
    own = enriched("own", TWO, {})
    with app.app_context():
        give_clip_to(app, own, User.query.filter_by(username="own-only").one().id)
    done = enriched("done", TWO, {})
    admin_client.put(REVIEWED.format(done))
    silent = enriched("silent", [], {})  # skipped automatically

    assert client.get(QUEUE).status_code == 401
    assert viewer.get(QUEUE).get_json() == []
    assert [c["video_id"] for c in own_only.get(QUEUE).get_json()] == [own]
    assert {c["video_id"] for c in user_client.get(QUEUE).get_json()} == {others, own}  # may upload
    ids = {c["video_id"] for c in admin_client.get(QUEUE).get_json()}
    assert ids == {others, own}
    assert done not in ids and silent not in ids


def test_a_queue_entry_carries_what_the_list_shows(enriched, admin_client):
    vid = enriched("shown", TWO, {})
    [entry] = admin_client.get(QUEUE).get_json()
    assert entry["video_id"] == vid and entry["title"] == "shown"
    assert entry["held_at"] and entry["duration"] is not None
    assert entry["uploader"]["username"] == "admin" and entry["game"] is None
    assert entry["saved_by"] is None and entry["saved_at"] is None
    admin_client.put(f"/api/clips/{vid}/correction", json={
        "extends": None, "words": [{"text": "hi", "start": 0, "end": 0.2, "speaker": "speaker_0"}], "persons": {}})
    [entry] = admin_client.get(QUEUE).get_json()
    assert entry["saved_by"]["username"] == "admin" and entry["saved_at"]


def test_an_unmarked_clip_returns_to_the_queue(enriched, admin_client):
    vid = enriched("a", TWO, {})
    admin_client.put(REVIEWED.format(vid))
    assert admin_client.get(QUEUE).get_json() == []
    admin_client.delete(REVIEWED.format(vid))
    assert [c["video_id"] for c in admin_client.get(QUEUE).get_json()] == [vid]


CONFIG = "/api/admin/config"


def test_a_stale_settings_page_cannot_bring_back_the_old_gate_value(admin_client):
    stale = admin_client.get(CONFIG).get_json()  # read while the gate is on
    admin_client.put(SETTINGS, json={"hold_gemini_until_reviewed": False})
    assert admin_client.put(CONFIG, json={"config": stale}).status_code == 200
    assert admin_client.get("/api/admin/enrichment").get_json()["hold_gemini_until_reviewed"] is False
    assert admin_client.get(CONFIG).get_json()["enrichment"]["hold_gemini_until_reviewed"] is False


def test_the_general_config_save_cannot_set_the_gate_either(admin_client):
    config = admin_client.get(CONFIG).get_json()
    config.setdefault("enrichment", {})["hold_gemini_until_reviewed"] = False
    assert admin_client.put(CONFIG, json={"config": config}).status_code == 200
    assert admin_client.get("/api/admin/enrichment").get_json()["hold_gemini_until_reviewed"] is True


def test_the_settings_route_keeps_the_config_files_mode_and_leaves_no_temp_file(app, admin_client, monkeypatch):
    import os
    path = app.config["PATHS"]["data"] / "config.json"
    os.chmod(path, 0o644)
    assert admin_client.put(SETTINGS, json={"hold_gemini_until_reviewed": False}).status_code == 200
    assert oct(os.stat(path).st_mode & 0o777) == "0o644"
    assert list(path.parent.glob("*.tmp")) == []

    def broken(*args):
        raise OSError("disk full")
    monkeypatch.setattr(os, "replace", broken)
    with app.app_context():
        from fireshare.review import settings
        with pytest.raises(OSError):
            settings.set_hold(True)
    assert list(path.parent.glob("*.tmp")) == []


def test_the_gate_setting_is_not_re_read_until_the_file_changes(app, admin_client, monkeypatch):
    from fireshare.review import settings
    reads = []
    real = settings.json.load
    monkeypatch.setattr(settings.json, "load", lambda f: reads.append(1) or real(f))
    with app.app_context():
        assert [settings.hold_enabled() for _ in range(5)] == [True] * 5
        assert len(reads) == 1
        path = app.config["PATHS"]["data"] / "config.json"
        config = real(open(path))
        config.setdefault("enrichment", {})["hold_gemini_until_reviewed"] = False
        path.write_text(__import__("json").dumps(config))  # edited by hand
        assert settings.hold_enabled() is False


def test_the_queue_costs_the_same_number_of_queries_however_many_clips_wait(app, enriched, admin_client):
    from sqlalchemy import event
    from fireshare import db
    from fireshare.models import GameMetadata, VideoGameLink
    with app.app_context():
        engine = db.engine

    def waiting(title):  # each clip has a game of its own, so nothing is loaded twice
        vid = enriched(title, TWO, {})
        with app.app_context():
            game = GameMetadata(name=f"Game {title}")
            db.session.add(game)
            db.session.commit()
            db.session.add(VideoGameLink(video_id=vid, game_id=game.id))
            db.session.commit()
        admin_client.put(f"/api/clips/{vid}/correction", json={
            "extends": None, "words": [{"text": "hi", "start": 0, "end": 0.2, "speaker": "speaker_0"}],
            "persons": {}})

    def queries():
        seen = []
        def count(conn, cursor, statement, *rest):
            seen.append(statement)
        event.listen(engine, "before_cursor_execute", count)
        try:
            body = admin_client.get(QUEUE).get_json()
        finally:
            event.remove(engine, "before_cursor_execute", count)
        return len(seen), body

    waiting("one")
    few, body = queries()
    assert body[0]["game"] == "Game one" and body[0]["saved_by"]["username"] == "admin"
    waiting("two")
    waiting("three")
    many, body = queries()
    assert len(body) == 3 and many == few
