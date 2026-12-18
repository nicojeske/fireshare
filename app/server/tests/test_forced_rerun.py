"""Re-runs and corrected Clips: normal scribe re-runs leave a Correction alone, renormalise
rewrites only Scribe's original, and a forced re-run for one Clip is the only way to replace
a Correction. Everything goes through HTTP (or the admin service the CLI shares) and the
runner; only Scribe, the embedder and Gemini are faked."""
from conftest import TWO, bearer, mark_reviewed, run_enrichment
from test_corrections import FIXED, editor_client, save, texts, upload_as

ADMIN = "/api/admin/enrichment"
FORCE = "/api/clips/{}/scribe/force-rerun"
REVIEWED = "/api/clips/{}/reviewed"
CONTEXT = "/api/clips/{}/context"


def ctx(client, vid):
    return client.get(CONTEXT.format(vid)).get_json()


def corrected(enriched, admin_client, title="a"):
    vid = enriched(title, TWO, {})
    cid = save(admin_client, vid, FIXED).get_json()["id"]
    return vid, cid


def scribe_status(client, vid):
    return ctx(client, vid)["steps"]["scribe"]["status"]


def test_an_admin_rerun_of_scribe_skips_a_corrected_clip(app, enriched, admin_client):
    corrected_vid, _ = corrected(enriched, admin_client)
    plain = enriched("b", TWO, {})
    resp = admin_client.post(ADMIN + "/rerun", json={"step": "scribe", "video_ids": [corrected_vid, plain]})
    assert resp.status_code == 200
    assert scribe_status(admin_client, corrected_vid) == "done"
    assert scribe_status(admin_client, plain) == "pending"
    assert texts(admin_client, corrected_vid) == ["eins", "zwei", "Drei", "vier"]
    assert ctx(admin_client, corrected_vid)["transcript"]["correction"]["id"]


def test_other_steps_are_rerun_on_a_corrected_clip_as_usual(app, enriched, admin_client):
    vid, _ = corrected(enriched, admin_client)
    admin_client.post(ADMIN + "/rerun", json={"step": "embed", "video_ids": [vid]})
    assert ctx(admin_client, vid)["steps"]["embed"]["status"] == "pending"
    assert scribe_status(admin_client, vid) == "done"


def test_a_stale_scribe_rerun_skips_a_corrected_clip(app, enriched, admin_client, monkeypatch):
    from fireshare.enrichment.steps import scribe
    corrected_vid, _ = corrected(enriched, admin_client)
    plain = enriched("b", TWO, {})
    monkeypatch.setattr(scribe.ADAPTER, "prompt_version", "2")
    assert admin_client.post(ADMIN + "/rerun", json={"step": "scribe"}).get_json() == {"count": 3}  # plain clip only
    assert scribe_status(admin_client, corrected_vid) == "done"
    assert scribe_status(admin_client, plain) == "pending"


def test_backfill_does_not_recreate_scribe_for_a_corrected_clip(app, enriched, admin_client):
    from fireshare import db
    from fireshare.enrichment import admin
    from fireshare.enrichment.models import EnrichmentStep
    vid, _ = corrected(enriched, admin_client)
    with app.app_context():
        EnrichmentStep.query.filter_by(video_id=vid, step="scribe").delete()
        db.session.commit()
        admin.backfill()
        assert EnrichmentStep.query.filter_by(video_id=vid, step="scribe").count() == 0
    assert texts(admin_client, vid) == ["eins", "zwei", "Drei", "vier"]


def test_renormalise_leaves_the_correction_untouched(app, enriched, admin_client):
    from fireshare import db
    from fireshare.enrichment import admin
    from fireshare.enrichment.models import EnrichmentStep
    vid, cid = corrected(enriched, admin_client)
    with app.app_context():
        row = EnrichmentStep.query.filter_by(video_id=vid, step="scribe").one()
        row.output = {**row.output, "words": [{k: v for k, v in w.items() if k != "logprob"} for w in row.output["words"]]}
        db.session.commit()
        admin.renormalise_scribe()
    assert texts(admin_client, vid) == ["eins", "zwei", "Drei", "vier"]
    assert ctx(admin_client, vid)["transcript"]["correction"]["id"] == cid


def test_a_forced_rerun_deletes_the_correction_and_holds_gemini_like_a_new_clip(app, enriched, admin_client,
                                                                              gemini_client, scribe_client):
    vid, cid = corrected(enriched, admin_client)
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 1
    scribe_client.reply = {"language_code": "deu", "words": [
        {"text": "neu", "type": "word", "start": 0.0, "end": 1.0, "speaker_id": "speaker_0"}]}

    assert admin_client.post(FORCE.format(vid)).status_code == 200
    c = ctx(admin_client, vid)
    assert c["transcript"] is None or c["transcript"].get("correction") is None
    assert c["review"]["state"] == "awaiting_review" and c["review"]["saved_by"] is None
    assert {s: v["status"] for s, v in c["steps"].items()}["scribe"] == "pending"
    assert c["steps"]["gemini"]["status"] == "pending"

    run_enrichment(app)
    c = ctx(admin_client, vid)
    assert [w["text"] for w in c["transcript"]["words"]] == ["neu"]
    assert c["transcript"]["correction"] is None
    assert c["review"]["state"] == "awaiting_review"
    assert c["steps"]["gemini"]["status"] == "pending"
    assert len(gemini_client.calls) == 1  # held again, no second call

    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 2


def test_a_forced_rerun_with_an_empty_new_transcript_is_skipped_automatically(
        app, enriched, admin_client, gemini_client, scribe_client):
    vid, cid = corrected(enriched, admin_client)
    mark_reviewed(app, admin_client, vid)
    assert len(gemini_client.calls) == 1
    scribe_client.reply = {"language_code": "deu", "words": []}
    assert admin_client.post(FORCE.format(vid)).status_code == 200
    assert ctx(admin_client, vid)["review"]["state"] == "awaiting_review"
    run_enrichment(app)
    c = ctx(admin_client, vid)
    assert (c["review"]["state"], c["review"]["by"], c["review"]["automatic"]) == ("skipped", None, True)
    assert c["steps"]["gemini"]["status"] == "done"
    assert len(gemini_client.calls) == 2  # released like a new clip's empty Transcript


def test_a_save_extending_the_forcibly_deleted_correction_is_refused(app, enriched, admin_client):
    vid, cid = corrected(enriched, admin_client)
    admin_client.post(FORCE.format(vid))
    resp = save(admin_client, vid, FIXED, extends=cid)
    assert resp.status_code == 409 and resp.get_json()["code"] == "correction_reset"


def test_a_forced_rerun_on_a_clip_without_a_correction_still_resets_and_holds(app, enriched, admin_client):
    vid = enriched("a", TWO, {})
    admin_client.put(REVIEWED.format(vid))
    assert admin_client.post(FORCE.format(vid)).status_code == 200
    assert ctx(admin_client, vid)["review"]["state"] == "awaiting_review"
    assert scribe_status(admin_client, vid) == "pending"


def test_a_forced_rerun_needs_edit_rights_a_session_and_a_known_clip(app, enriched, admin_client, user_client, client,
                                                                    make_clip, scribe_client, mint):
    others, _ = corrected(enriched, admin_client)
    contributor = editor_client(app, "contributor", ("view_private", "upload", "edit_own"))
    curator = editor_client(app, "curator", ("view_private", "upload", "edit_own", "edit_any"))
    own = upload_as(app, contributor, make_clip, scribe_client, "own")

    assert client.post(FORCE.format(others)).status_code == 401
    for refused in (user_client, contributor):
        assert refused.post(FORCE.format(others)).status_code == 403
    assert ctx(admin_client, others)["transcript"]["correction"]["id"]  # nothing happened

    assert client.post(FORCE.format(others), headers=bearer(mint()["secret"])).status_code == 401
    assert contributor.post(FORCE.format(own)).status_code == 200
    assert curator.post(FORCE.format(others)).status_code == 200
    assert admin_client.post(FORCE.format("nosuchclip")).status_code == 404
