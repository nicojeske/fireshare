"""Corrections: saving and reverting a person's edited Transcript, and every reader seeing
it (Clip Context, the gemini prompt, embed's spans). Everything goes through HTTP and the
runner; only Scribe, the embedder and Gemini are faked."""
from conftest import TWO, mark_reviewed, run_enrichment

CORRECTION = "/api/clips/{}/correction"
CONTEXT = "/api/clips/{}/context"  # the session read path


def word(text, start, end, speaker, **extra):
    return {"text": text, "start": start, "end": end, "speaker": speaker, **extra}


# speaker_0 says "eins zwei", then speaker_1 says "Drei" (fixed) and "vier"
FIXED = [word("eins", 0.0, 1.0, "speaker_0"), word("zwei", 1.0, 2.0, "speaker_0"),
         word("Drei", 2.0, 3.0, "speaker_1"), word("vier", 3.0, 4.0, "speaker_1")]


def save(client, vid, words, extends=None, persons=None):
    return client.put(CORRECTION.format(vid), json={"extends": extends, "words": words, "persons": persons or {}})


def transcript(client, vid):
    return client.get(CONTEXT.format(vid)).get_json()["transcript"]


def texts(client, vid):
    return [w["text"] for w in transcript(client, vid)["words"]]


def test_saving_new_correction_is_what_clip_context_shows(enriched, admin_client):
    vid = enriched("a", TWO, {})
    resp = save(admin_client, vid, FIXED)
    assert resp.status_code == 201
    t = transcript(admin_client, vid)
    assert [w["text"] for w in t["words"]] == ["eins", "zwei", "Drei", "vier"]
    assert t["turns"] == [{"speaker": "speaker_0", "start": 0.0, "end": 2.0, "text": "eins zwei"},
                          {"speaker": "speaker_1", "start": 2.0, "end": 4.0, "text": "Drei vier"}]
    assert t["correction"]["id"] == resp.get_json()["id"]


def test_saving_extends_replaces_the_words_and_records_who_saved(enriched, admin_client):
    vid = enriched("a", TWO, {})
    cid = save(admin_client, vid, FIXED).get_json()["id"]
    resp = save(admin_client, vid, FIXED[:3] + [word("fünf", 3.0, 4.0, "speaker_1")], extends=cid)
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["id"] == cid and body["saved_by"]["username"] == "admin" and body["saved_at"]
    assert texts(admin_client, vid) == ["eins", "zwei", "Drei", "fünf"]
    assert transcript(admin_client, vid)["correction"] == body


def editor_client(app, name="editor", perms=("edit_any",)):
    """A signed-in non-admin with `perms`."""
    import json
    from werkzeug.security import generate_password_hash
    from fireshare import db
    from fireshare.models import User
    with app.app_context():
        db.session.add(User(username=name, admin=False, permissions=json.dumps(list(perms)),
                            password=generate_password_hash("pw-" + name, method="pbkdf2:sha256")))
        db.session.commit()
    c = app.test_client()
    assert c.post("/api/login", json={"username": name, "password": "pw-" + name}).status_code == 200
    return c


def test_two_sessions_both_save_and_the_last_one_wins(app, enriched, admin_client):
    vid = enriched("a", TWO, {})
    editor = editor_client(app)
    cid = save(admin_client, vid, FIXED).get_json()["id"]
    assert save(editor, vid, FIXED[:2], extends=cid).status_code == 200
    assert save(admin_client, vid, FIXED[:3], extends=cid).status_code == 200
    assert texts(editor, vid) == ["eins", "zwei", "Drei"]
    assert transcript(editor, vid)["correction"]["saved_by"]["username"] == "admin"


def test_revert_to_scribe_shows_scribes_unchanged_transcript_again(enriched, admin_client):
    vid = enriched("a", TWO, {})
    scribe_view = transcript(admin_client, vid)
    assert scribe_view["correction"] is None
    save(admin_client, vid, FIXED)
    assert admin_client.delete(CORRECTION.format(vid)).status_code == 204
    assert transcript(admin_client, vid) == scribe_view


def test_a_save_extending_a_reverted_correction_is_refused_and_stores_nothing(enriched, admin_client):
    vid = enriched("a", TWO, {})
    cid = save(admin_client, vid, FIXED).get_json()["id"]
    admin_client.delete(CORRECTION.format(vid))
    resp = save(admin_client, vid, FIXED[:1], extends=cid)
    assert resp.status_code == 409 and resp.get_json()["code"] == "correction_reset"
    assert texts(admin_client, vid) == ["eins", "zwei", "drei", "vier"]


def test_a_save_extending_a_correction_replaced_by_a_newer_one_is_refused(enriched, admin_client):
    vid = enriched("a", TWO, {})
    old = save(admin_client, vid, FIXED).get_json()["id"]
    admin_client.delete(CORRECTION.format(vid))
    new = save(admin_client, vid, FIXED[:2]).get_json()["id"]
    assert new != old
    resp = save(admin_client, vid, FIXED[:1], extends=old)
    assert resp.status_code == 409 and resp.get_json()["code"] == "correction_reset"
    assert texts(admin_client, vid) == ["eins", "zwei"]
    assert transcript(admin_client, vid)["correction"]["id"] == new


def test_starting_a_correction_when_one_exists_overwrites_it(enriched, admin_client):
    vid = enriched("a", TWO, {})
    cid = save(admin_client, vid, FIXED).get_json()["id"]
    resp = save(admin_client, vid, FIXED[:2])
    assert resp.status_code == 200 and resp.get_json()["id"] == cid
    assert texts(admin_client, vid) == ["eins", "zwei"]


def test_touched_words_never_show_as_unsure(app, enriched, admin_client):
    from fireshare import db
    from fireshare.enrichment.models import EnrichmentStep
    vid = enriched("a", TWO, {})
    with app.app_context():  # as Scribe alone wrote it, before MAI
        row = EnrichmentStep.query.filter_by(video_id=vid, step="scribe").one()
        row.output = {**row.output, "words": [{**w, "logprob": -2.0} for w in row.output["words"]]}
        db.session.commit()
    assert all(w.get("unsure") for w in transcript(admin_client, vid)["words"])
    # "eins" untouched (keeps its logprob), "zwei" edited, "drei"/"vier" dropped, "elf" inserted
    save(admin_client, vid, [word("eins", 0.0, 1.0, "speaker_0", logprob=-2.0), word("zwo", 1.0, 2.0, "speaker_0"),
                             word("elf", 2.0, 3.0, "speaker_1")])
    assert [(w["text"], bool(w.get("unsure"))) for w in transcript(admin_client, vid)["words"]] == [
        ("eins", True), ("zwo", False), ("elf", False)]


def test_a_correction_keeps_the_unsure_mark_of_untouched_words_only(enriched, admin_client, scribe_client):
    scribe_client.scribe = {"text": "", "words": []}  # Scribe heard none of it
    vid = enriched("a", TWO, {})
    assert all(w.get("unsure") for w in transcript(admin_client, vid)["words"])
    save(admin_client, vid, [word("eins", 0.0, 1.0, "speaker_0", unsure=True), word("zwo", 1.0, 2.0, "speaker_0"),
                             word("elf", 2.0, 3.0, "speaker_1", unsure=False)])
    assert [("unsure" in w) for w in transcript(admin_client, vid)["words"]] == [True, False, False]


def test_clip_context_keeps_the_correction_while_scribe_reruns(app, enriched, admin_client, scribe_client):
    vid = enriched("a", TWO, {})
    save(admin_client, vid, FIXED)
    scribe_client.reply = {"words": TWO[:1]}
    assert admin_client.post("/api/admin/enrichment/rerun",
                             json={"step": "scribe", "video_ids": [vid]}).status_code == 200
    assert texts(admin_client, vid) == ["eins", "zwei", "Drei", "vier"]
    run_enrichment(app)
    assert texts(admin_client, vid) == ["eins", "zwei", "Drei", "vier"]


def rerun(app, admin_client, vid, step):
    assert admin_client.post("/api/admin/enrichment/rerun", json={"step": step, "video_ids": [vid]}).status_code == 200
    run_enrichment(app)


def test_the_gemini_prompt_reads_the_corrected_words(app, enriched, admin_client, gemini_client):
    vid = enriched("a", TWO, {})
    mark_reviewed(app, admin_client, vid)
    assert "speaker_1: drei vier" in gemini_client.calls[-1]["prompt"]
    save(admin_client, vid, FIXED)  # back to awaiting review
    mark_reviewed(app, admin_client, vid)
    rerun(app, admin_client, vid, "gemini")
    assert "speaker_1: Drei vier" in gemini_client.calls[-1]["prompt"]


def test_embed_spans_leave_out_crosstalk(app, enriched, admin_client, embedder):
    vid = enriched("a", TWO, {})
    save(admin_client, vid, [word("eins", 0.0, 4.0, "speaker_0"), word("hm", 1.0, 2.0, "speaker_1"),
                             word("oh", 3.0, 5.0, "speaker_2"), word("ja", 3.5, 4.5, "speaker_3")])
    rerun(app, admin_client, vid, "embed")
    # speaker_1 talks only over speaker_0, speaker_3 only over speaker_2 and speaker_0: no voice
    assert embedder.calls[-1]["spans"] == {"speaker_0": [(0.0, 1.0), (2.0, 3.0)], "speaker_2": [(4.5, 5.0)]}


def test_embed_takes_spans_per_label_from_the_corrected_words(app, enriched, admin_client, embedder):
    vid = enriched("a", TWO, {})
    moved = [word("eins", 0.0, 1.0, "speaker_0"), word("zwei", 1.0, 2.0, "speaker_0"),
             word("drei", 2.0, 3.0, "speaker_0"), word("vier", 3.0, 4.0, "speaker_2")]
    save(admin_client, vid, moved)
    rerun(app, admin_client, vid, "embed")
    assert embedder.calls[-1]["spans"] == {"speaker_0": [(0.0, 3.0)], "speaker_2": [(3.0, 4.0)]}


CONTRIBUTOR = ("view_private", "upload", "edit_own", "delete_own", "manage_tags")
CURATOR = CONTRIBUTOR + ("edit_any", "delete_any", "manage_games", "transcode", "manage_library")


def upload_as(app, client, make_clip, scribe_client, name):
    scribe_client.reply = {"words": TWO}
    with make_clip(f"{name}.mp4", color="green", freq=777).open("rb") as f:
        assert client.post("/api/upload", data={"file": (f, f"{name}.mp4")},
                           content_type="multipart/form-data").status_code == 201
    run_enrichment(app)
    return next(v["video_id"] for v in client.get("/api/videos?sort=updated_at desc").get_json()["videos"]
                if v["info"]["title"] == name)


def test_save_and_revert_need_the_review_right_on_the_clip(app, enriched, admin_client, client,
                                                          make_clip, scribe_client):
    others = enriched("others", TWO, {})
    contributor = editor_client(app, "contributor", CONTRIBUTOR)
    curator = editor_client(app, "curator", CURATOR)
    own = upload_as(app, contributor, make_clip, scribe_client, "own")

    assert save(client, others, FIXED).status_code == 401
    assert client.delete(CORRECTION.format(others)).status_code == 401
    for refused in (editor_client(app, "viewer", ("view_private",)),
                    editor_client(app, "own-only", ("edit_own",))):  # someone else's clip
        assert save(refused, others, FIXED).status_code == 403
        assert refused.delete(CORRECTION.format(others)).status_code == 403
    assert transcript(admin_client, others)["correction"] is None

    for allowed, vid in ((contributor, own), (contributor, others), (curator, others), (admin_client, others)):
        assert save(allowed, vid, FIXED).status_code in (200, 201)
        assert allowed.delete(CORRECTION.format(vid)).status_code == 204
    assert save(admin_client, "nosuchclip", FIXED).status_code == 404
    assert admin_client.delete(CORRECTION.format("nosuchclip")).status_code == 404


def test_malformed_saves_are_refused(enriched, admin_client, person):
    vid = enriched("a", TWO, {})
    ana = person("ana")
    url = CORRECTION.format(vid)
    for body in ({"words": FIXED, "persons": {}},  # no `extends`
                 {"extends": 5, "words": FIXED},
                 {"extends": None, "words": "nope"},
                 {"extends": None, "words": [{"text": "x", "start": 0.0, "end": 1.0}]},
                 {"extends": None, "words": [word("x", 2.0, 1.0, "speaker_0")]},
                 {"extends": None, "words": FIXED, "persons": {"speaker_0": 9999}},
                 {"extends": None, "words": FIXED, "persons": {"speaker_0": "ana"}}):
        assert admin_client.put(url, json=body).status_code == 400, body
    assert transcript(admin_client, vid)["correction"] is None
    assert save(admin_client, vid, FIXED, persons={"speaker_0": ana["id"], "speaker_1": None}).status_code == 201


def test_a_speaker_whose_own_words_overlap_is_refused_naming_speaker_and_time(enriched, admin_client):
    vid = enriched("a", TWO, {})
    clash = [word("eins", 0.0, 2.0, "speaker_0"), word("zwei", 1.5, 3.0, "speaker_0")]
    resp = save(admin_client, vid, clash)
    assert resp.status_code == 400
    assert "speaker_0" in resp.get_json()["error"] and "1.5" in resp.get_json()["error"]
    assert transcript(admin_client, vid)["correction"] is None


def test_crosstalk_touching_and_zero_length_words_are_accepted(enriched, admin_client):
    vid = enriched("a", TWO, {})
    words = [word("eins", 0.0, 2.0, "speaker_0"), word("hm", 1.0, 1.5, "speaker_1"),  # Crosstalk
             word("zwei", 2.0, 3.0, "speaker_0"),  # touching its Speaker's previous word
             word("oh", 3.0, 3.0, "speaker_0"), word("ah", 3.0, 3.0, "speaker_0")]  # zero-length
    assert save(admin_client, vid, words).status_code == 201


def test_zero_length_words_at_an_equal_start_are_accepted_in_any_order(enriched, admin_client):
    vid = enriched("a", TWO, {})
    words = [word("lang", 1.0, 2.0, "speaker_0"), word("oh", 1.0, 1.0, "speaker_0")]
    assert save(admin_client, vid, words).status_code == 201


def test_clip_context_lists_the_corrections_speakers(enriched, admin_client):
    vid = enriched("a", TWO, {})
    save(admin_client, vid, FIXED[:3] + [word("vier", 3.0, 4.0, "speaker_2")], persons={"speaker_3": None})
    assert [s["label"] for s in transcript(admin_client, vid)["speakers"]] == [
        "speaker_0", "speaker_1", "speaker_2", "speaker_3"]
