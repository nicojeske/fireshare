"""Speakers on a corrected Clip: labels and Persons come from the Correction, suggestions
from the stored embedding of a Speaker row with the same label, and the Speaker PUT writes
into the Correction. Everything goes through HTTP and the runner; only Scribe and the
embedder are faked."""
from conftest import TWO, confirm_speaker, run_enrichment, speakers_of, teach
from test_corrections import CORRECTION, editor_client, save, transcript, word

SPK = "/api/clips/{}/speakers"

# speaker_0 keeps "eins zwei"; "drei" is split off into speaker_2; "vier" stays speaker_1
SPLIT = [word("eins", 0.0, 1.0, "speaker_0"), word("zwei", 1.0, 2.0, "speaker_0"),
         word("drei", 2.0, 3.0, "speaker_2"), word("vier", 3.0, 4.0, "speaker_1")]


def listed(client, vid):
    return {s["label"]: s for s in client.get(SPK.format(vid)).get_json()["speakers"]}


def test_corrected_clip_lists_the_corrections_labels_and_persons(enriched, admin_client, person):
    ana, ben = person("ana"), person("ben")
    vid = enriched("a", TWO, {})
    assert save(admin_client, vid, SPLIT, persons={"speaker_1": ben["id"], "speaker_3": ana["id"]}).status_code == 201
    for view in (listed(admin_client, vid), speakers_of(admin_client, vid)):
        assert sorted(view) == ["speaker_0", "speaker_1", "speaker_2", "speaker_3"]
        assert (view["speaker_1"]["status"], view["speaker_1"]["name"]) == ("confirmed", "ben")
        assert (view["speaker_3"]["status"], view["speaker_3"]["person_id"]) == ("confirmed", ana["id"])
        assert view["speaker_0"]["status"] == view["speaker_2"]["status"] == "anonymous"


def test_original_label_keeps_its_suggestion_and_new_labels_have_none(enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    teach(admin_client, a, "speaker_0", ana["id"])
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0], "speaker_1": [1, 0, 0, 0]})
    save(admin_client, b, SPLIT, persons={"speaker_3": None})
    s = listed(admin_client, b)
    assert (s["speaker_0"]["status"], s["speaker_0"]["name"]) == ("suggested", "ana")
    assert (s["speaker_1"]["status"], s["speaker_1"]["name"]) == ("suggested", "ana")
    for label in ("speaker_2", "speaker_3"):  # split off, added: no row, no suggestion
        assert (s[label]["status"], s[label]["person_id"], s[label]["score"]) == ("anonymous", None, None)


def test_person_on_a_speaker_row_does_not_show_once_corrected(enriched, admin_client, person):
    ana = person("ana")
    vid = enriched("a", TWO, {})
    confirm_speaker(admin_client, vid, "speaker_0", ana["id"])
    save(admin_client, vid, SPLIT, persons={"speaker_0": None})  # cleared; left out, it would be kept
    assert listed(admin_client, vid)["speaker_0"]["status"] != "confirmed"


def test_overlap_carry_over_never_sets_a_person_on_a_corrected_clip(app, enriched, admin_client, person):
    ana = person("ana")
    vid = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, vid, "speaker_0", ana["id"])
    save(admin_client, vid, SPLIT, persons={"speaker_0": None})  # cleared; left out, it would be kept
    assert admin_client.post("/api/admin/enrichment/rerun",
                             json={"step": "embed", "video_ids": [vid]}).status_code == 200
    run_enrichment(app)  # embed rebuilds the rows; speaker_0's spans match the old row 100%
    from fireshare.speakers import Speaker
    with app.app_context():
        rows = {s.label: s.person_id for s in Speaker.query.filter_by(video_id=vid)}
    assert sorted(rows) == ["speaker_0", "speaker_1", "speaker_2"]
    assert set(rows.values()) == {None}
    assert listed(admin_client, vid)["speaker_0"]["status"] != "confirmed"


def test_speaker_put_on_a_corrected_clip_writes_into_the_correction(app, enriched, admin_client, person):
    ana = person("ana")
    vid = enriched("a", TWO, {})
    cid = save(admin_client, vid, SPLIT).get_json()["id"]
    editor = editor_client(app)
    r = confirm_speaker(editor, vid, "speaker_2", ana["id"])  # a split-off label has no row
    assert r.status_code == 200
    t = transcript(admin_client, vid)
    assert r.get_json() == {"label": "speaker_2", "name": "ana", "person_id": ana["id"], "status": "confirmed",
                            "score": None, "has_voice": False, "correction": t["correction"],
                            "previous_saved_by": r.get_json()["previous_saved_by"]}
    assert r.get_json()["previous_saved_by"]["username"] == "admin"
    assert t["correction"]["id"] == cid and t["correction"]["saved_by"]["username"] == "editor"
    assert [w["text"] for w in t["words"]] == ["eins", "zwei", "drei", "vier"]  # words untouched
    assert listed(admin_client, vid)["speaker_2"]["name"] == "ana"
    cleared = confirm_speaker(admin_client, vid, "speaker_2", None).get_json()
    assert cleared["status"] == "anonymous"
    assert transcript(admin_client, vid)["correction"]["saved_by"]["username"] == "admin"


def test_speaker_put_on_a_corrected_clip_writes_no_speaker_row(app, enriched, admin_client, person):
    ana = person("ana")
    vid = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    save(admin_client, vid, SPLIT)
    confirm_speaker(admin_client, vid, "speaker_0", ana["id"])
    from fireshare.speakers import Speaker, VoiceSample
    with app.app_context():
        assert Speaker.query.filter_by(video_id=vid, label="speaker_0").one().person_id is None
        assert VoiceSample.query.count() == 0
    # reverting to Scribe drops the name with the Correction
    assert admin_client.delete(CORRECTION.format(vid)).status_code == 204
    assert listed(admin_client, vid)["speaker_0"]["status"] == "anonymous"


def test_speaker_put_on_a_corrected_clip_refuses_labels_not_in_the_correction(enriched, admin_client, person):
    ana = person("ana")
    vid = enriched("a", TWO, {})
    save(admin_client, vid, [word("eins", 0.0, 1.0, "speaker_0")])  # speaker_1 merged away
    assert confirm_speaker(admin_client, vid, "speaker_1", ana["id"]).status_code == 404
    assert confirm_speaker(admin_client, vid, "speaker_0", 9999).status_code == 404


def test_speaker_put_on_a_corrected_clip_needs_the_review_right(app, enriched, admin_client, client, person):
    ana = person("ana")
    vid = enriched("a", TWO, {})
    save(admin_client, vid, SPLIT)
    assert confirm_speaker(editor_client(app, "viewer", ("view_private",)), vid, "speaker_0", ana["id"]).status_code == 403
    assert confirm_speaker(client, vid, "speaker_0", ana["id"]).status_code == 401
    assert listed(admin_client, vid)["speaker_0"]["status"] == "anonymous"
