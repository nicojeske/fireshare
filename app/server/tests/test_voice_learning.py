"""Voice Profiles learn only at Mark reviewed: one confirmed sample per named Speaker of the
reviewed Clip, replaced (never added to) on a second review; saving, naming and Skip review
write none; rebuilding Speakers, Revert to Scribe and a forced re-run take the Clip's samples
away. Learning is observed where it matters: the suggestion on another Clip. Everything goes
through HTTP and the runner; only Scribe and the embedder are faked."""
import pytest

from conftest import TWO, clip_context, confirm_speaker, run_enrichment, speakers_of
from test_corrections import CORRECTION, save, word

REVIEWED = "/api/clips/{}/reviewed"


def review(client, vid):
    assert client.put(REVIEWED.format(vid)).status_code == 200


def learned(app, enriched, client, vector, title="probe"):
    """(status, name) of speaker_0 on a fresh Clip whose voice is `vector`."""
    probe = enriched(title, TWO, {"speaker_0": vector})
    view = speakers_of(client, probe)["speaker_0"]
    return view["status"], view["name"]


def test_naming_writes_no_sample_and_mark_reviewed_learns_from_it(app, enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    assert learned(app, enriched, admin_client, [1, 0, 0, 0], "before") == ("anonymous", None)
    review(admin_client, a)
    assert learned(app, enriched, admin_client, [1, 0, 0, 0], "after") == ("suggested", "ana")


# A probe at cos 0.462 to the centroid of [1,0,0,0] and [0,1,0,0]; if the first counted
# twice the centroid would lean to it and the probe fall to 0.158, below the cutoff.
PROBE = [-0.3, 0.954, 0, 0]


def test_marking_reviewed_twice_does_not_count_the_clip_twice(app, enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    b = enriched("b", TWO, {"speaker_0": [0, 1, 0, 0]})
    for vid in (a, b):
        confirm_speaker(admin_client, vid, "speaker_0", ana["id"])
        review(admin_client, vid)
    review(admin_client, a)
    probe = enriched("probe", TWO, {"speaker_0": PROBE})
    view = speakers_of(admin_client, probe)["speaker_0"]
    assert (view["name"], view["score"]) == ("ana", 0.462)


def test_a_second_review_replaces_what_the_first_one_taught(app, enriched, admin_client, person):
    ana, ben = person("ana"), person("ben")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    review(admin_client, a)
    confirm_speaker(admin_client, a, "speaker_0", ben["id"])
    review(admin_client, a)
    assert learned(app, enriched, admin_client, [1, 0, 0, 0]) == ("suggested", "ben")


# speaker_1's words are re-attributed to a new speaker_2, named ana in the Correction
RELABELLED = [word("eins", 0.0, 1.0, "speaker_0"), word("zwei", 1.0, 2.0, "speaker_0"),
              word("drei", 2.0, 3.0, "speaker_2"), word("vier", 3.0, 4.0, "speaker_2")]


def test_mark_reviewed_on_a_corrected_clip_embeds_the_corrected_speakers_and_learns_their_persons(
        app, enriched, admin_client, person, embedder):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_2": [0, 0, 1, 0]})
    assert save(admin_client, a, RELABELLED, persons={"speaker_2": ana["id"]}).status_code == 201
    review(admin_client, a)
    assert clip_context(admin_client, a)["steps"]["embed"]["status"] == "pending"
    run_enrichment(app)
    assert embedder.calls[-1]["labels"] == ["speaker_0", "speaker_2"]
    assert learned(app, enriched, admin_client, [0, 0, 1, 0]) == ("suggested", "ana")


def test_saving_naming_and_skip_review_write_no_samples(app, enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0], "speaker_2": [0, 0, 1, 0]})
    b = enriched("b", TWO, {"speaker_0": [0, 1, 0, 0]})
    cid = save(admin_client, a, RELABELLED, persons={"speaker_2": ana["id"]}).get_json()["id"]
    save(admin_client, a, RELABELLED, extends=cid, persons={"speaker_2": ana["id"], "speaker_0": ana["id"]})
    assert confirm_speaker(admin_client, b, "speaker_0", ana["id"]).status_code == 200
    for vid in (a, b):
        assert admin_client.put(f"/api/clips/{vid}/skipped").status_code == 200
    run_enrichment(app)
    for n, vector in enumerate(([1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0])):
        assert learned(app, enriched, admin_client, vector, f"probe{n}") == ("anonymous", None)


@pytest.mark.parametrize("step", ["scribe", "embed"])
def test_rebuilding_an_unreviewed_clips_speakers_deletes_their_samples_but_keeps_the_person(
        app, enriched, admin_client, person, step):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    review(admin_client, a)
    assert admin_client.delete(REVIEWED.format(a)).status_code == 200  # back to awaiting review
    assert admin_client.post("/api/admin/enrichment/rerun",
                             json={"step": step, "video_ids": [a]}).status_code == 200
    run_enrichment(app)
    view = speakers_of(admin_client, a)["speaker_0"]
    assert (view["status"], view["name"]) == ("confirmed", "ana")  # carried over by overlap
    assert learned(app, enriched, admin_client, [1, 0, 0, 0]) == ("anonymous", None)


@pytest.mark.parametrize("step", ["scribe", "embed"])
def test_embed_rebuilding_a_reviewed_uncorrected_clip_relearns_its_persons(
        app, enriched, admin_client, person, step):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    review(admin_client, a)
    assert admin_client.post("/api/admin/enrichment/rerun",
                             json={"step": step, "video_ids": [a]}).status_code == 200
    run_enrichment(app)
    assert learned(app, enriched, admin_client, [1, 0, 0, 0]) == ("suggested", "ana")


def test_revert_to_scribe_deletes_the_clips_samples(app, enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_2": [0, 0, 1, 0]})
    save(admin_client, a, RELABELLED, persons={"speaker_2": ana["id"]})
    review(admin_client, a)
    run_enrichment(app)
    assert admin_client.delete(CORRECTION.format(a)).status_code == 204
    assert learned(app, enriched, admin_client, [0, 0, 1, 0]) == ("anonymous", None)


def test_a_forced_rerun_deletes_the_clips_samples(app, enriched, admin_client, person):
    ana = person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    review(admin_client, a)
    assert speakers_of(admin_client, b)["speaker_0"]["name"] == "ana"
    assert admin_client.post(f"/api/clips/{a}/scribe/force-rerun").status_code == 200
    assert speakers_of(admin_client, b)["speaker_0"]["status"] == "anonymous"  # before scribe runs again


# --- seed samples (hand-labelled, from import-speaker-labels) are never taken away ----------

def add_seed(app, video_id, label, person_id, vector):
    """A seed sample for `person_id`, tied to the Clip's Speaker `label`."""
    from fireshare import db
    from fireshare.speakers import SEED, Speaker, service
    with app.app_context():
        row = Speaker.query.filter_by(video_id=video_id, label=label).one()
        service.add_sample(person_id, vector, origin=SEED, source_speaker_id=row.id)
        db.session.commit()


SEED_VECTOR = [0, 0, 1, 0]


def seeded(app, enriched, person, title="a"):
    ana = person("ana")
    a = enriched(title, TWO, {"speaker_0": [1, 0, 0, 0]})
    add_seed(app, a, "speaker_0", ana["id"], SEED_VECTOR)
    return ana, a


def still_known(app, enriched, client, title="probe"):
    return learned(app, enriched, client, SEED_VECTOR, title) == ("suggested", "ana")


@pytest.mark.parametrize("step", ["scribe", "embed"])
def test_rebuilding_the_speakers_keeps_seed_samples(app, enriched, admin_client, person, step):
    ana, a = seeded(app, enriched, person)
    assert still_known(app, enriched, admin_client, "before")
    assert admin_client.post("/api/admin/enrichment/rerun",
                             json={"step": step, "video_ids": [a]}).status_code == 200
    run_enrichment(app)
    assert still_known(app, enriched, admin_client)


def test_revert_to_scribe_keeps_seed_samples(app, enriched, admin_client, person):
    ana, a = seeded(app, enriched, person)
    save(admin_client, a, RELABELLED, persons={"speaker_0": ana["id"]})
    assert admin_client.delete(CORRECTION.format(a)).status_code == 204
    assert still_known(app, enriched, admin_client)


def test_a_forced_rerun_keeps_seed_samples(app, enriched, admin_client, person):
    ana, a = seeded(app, enriched, person)
    assert admin_client.post(f"/api/clips/{a}/scribe/force-rerun").status_code == 200
    run_enrichment(app)
    assert still_known(app, enriched, admin_client)


def test_a_second_review_keeps_seed_samples_and_replaces_confirmed_ones(app, enriched, admin_client, person):
    ana, a = seeded(app, enriched, person)
    confirm_speaker(admin_client, a, "speaker_0", ana["id"])
    review(admin_client, a)
    review(admin_client, a)
    with app.app_context():
        from fireshare.speakers import VoiceSample
        assert sorted(s.origin for s in VoiceSample.query.all()) == ["confirmed", "seed"]
    assert still_known(app, enriched, admin_client)
