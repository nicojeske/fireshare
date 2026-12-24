"""Outdated saves: a save that states the revision it is based on is refused when somebody
else stored something since. Everything goes through HTTP; only Scribe and the embedder are
faked."""
import sqlite3
import threading
import time

import pytest

from conftest import MIGRATIONS, TWO, confirm_speaker
from test_corrections import CONTEXT, CORRECTION, FIXED, editor_client, save, texts, transcript


def save_on(client, vid, words, base, persons=None):
    """A save stating its base: the meta of the Correction it was made on, None for none."""
    return client.put(CORRECTION.format(vid), json={
        "extends": base and base["id"], "revision": base and base["revision"],
        "words": words, "persons": persons or {}})


@pytest.fixture
def tim(app):
    return editor_client(app, "tim")


@pytest.fixture
def clip(enriched):
    return enriched("a", TWO, {})


def test_every_save_raises_the_revision_and_clip_context_carries_it(clip, admin_client):
    first = save(admin_client, clip, FIXED).get_json()
    assert first["revision"] == 1
    assert transcript(admin_client, clip)["correction"]["revision"] == 1
    assert save(admin_client, clip, FIXED[:3], extends=first["id"]).get_json()["revision"] == 2
    assert transcript(admin_client, clip)["correction"]["revision"] == 2


def test_an_outdated_save_is_refused_with_who_and_when_and_stores_nothing(clip, admin_client, tim):
    base = save_on(admin_client, clip, FIXED, None).get_json()
    tims = save_on(tim, clip, FIXED[:2], base).get_json()
    before = transcript(admin_client, clip)

    resp = save_on(admin_client, clip, FIXED[:3], base)
    assert resp.status_code == 409
    body = resp.get_json()
    assert body["code"] == "correction_outdated" and body["error"]
    assert body["saved_by"]["username"] == "tim" and body["saved_at"] == tims["saved_at"]
    assert (body["id"], body["revision"]) == (tims["id"], 2)
    assert transcript(admin_client, clip) == before
    # from the version the refusal led to, saving goes on
    assert save_on(admin_client, clip, FIXED[:3], before["correction"]).status_code == 200


def test_a_refused_save_leaves_a_reviewed_clip_reviewed(clip, admin_client, tim):
    base = save_on(admin_client, clip, FIXED, None).get_json()
    save_on(tim, clip, FIXED[:2], base)
    assert tim.put(f"/api/clips/{clip}/reviewed").status_code == 200
    assert save_on(admin_client, clip, FIXED, base).status_code == 409
    assert admin_client.get(CONTEXT.format(clip)).get_json()["review"]["state"] == "reviewed"


def test_the_second_of_two_people_starting_a_correction_is_refused(clip, admin_client, tim):
    assert save_on(tim, clip, FIXED[:2], None).status_code == 201
    resp = save_on(admin_client, clip, FIXED, None)
    assert resp.status_code == 409 and resp.get_json()["code"] == "correction_outdated"
    assert resp.get_json()["saved_by"]["username"] == "tim"
    assert texts(admin_client, clip) == ["eins", "zwei"]


def test_a_run_of_saves_by_one_editor_goes_through(clip, admin_client):
    base = None
    for n in (1, 2, 3, 4):
        resp = save_on(admin_client, clip, FIXED[:n], base)
        assert resp.status_code == (201 if base is None else 200)
        base = resp.get_json()
        assert base["revision"] == n
    assert texts(admin_client, clip) == ["eins", "zwei", "Drei", "vier"]


def test_a_save_stating_no_revision_overwrites_as_before(clip, admin_client, tim):
    base = save(admin_client, clip, FIXED).get_json()
    save(tim, clip, FIXED[:2], extends=base["id"])
    assert save(admin_client, clip, FIXED[:3], extends=base["id"]).status_code == 200
    assert save(tim, clip, FIXED[:1]).status_code == 200  # starting one that exists already
    assert texts(admin_client, clip) == ["eins"]
    # and it counts as a change for those who do state theirs
    assert save_on(admin_client, clip, FIXED, base).get_json()["code"] == "correction_outdated"


def test_a_reset_correction_is_refused_as_reset_also_with_a_revision(clip, admin_client):
    old = save_on(admin_client, clip, FIXED, None).get_json()
    admin_client.delete(CORRECTION.format(clip))
    assert save_on(admin_client, clip, FIXED, old).get_json()["code"] == "correction_reset"
    save_on(admin_client, clip, FIXED[:2], None)  # another Correction, also at revision 1
    resp = save_on(admin_client, clip, FIXED, old)
    assert resp.status_code == 409 and resp.get_json()["code"] == "correction_reset"
    assert texts(admin_client, clip) == ["eins", "zwei"]


def test_malformed_revisions_are_refused(clip, admin_client):
    cid = save(admin_client, clip, FIXED).get_json()["id"]
    for extends, revision in ((cid, "1"), (cid, True), (cid, 1.0), (cid, None), (None, 1)):
        body = {"extends": extends, "revision": revision, "words": FIXED[:1], "persons": {}}
        assert admin_client.put(CORRECTION.format(clip), json=body).status_code == 400, body
    assert texts(admin_client, clip) == ["eins", "zwei", "Drei", "vier"]


def test_naming_raises_the_revision_and_the_same_editors_next_save_goes_through(clip, admin_client, person):
    ana = person("ana")
    base = save_on(admin_client, clip, FIXED, None).get_json()
    named = confirm_speaker(admin_client, clip, "speaker_0", ana["id"]).get_json()["correction"]
    assert (named["id"], named["revision"]) == (base["id"], 2)
    assert named == transcript(admin_client, clip)["correction"]
    persons = {"speaker_0": ana["id"]}
    assert save_on(admin_client, clip, FIXED[:3], named, persons).status_code == 200


def test_naming_is_never_outdated_but_makes_others_saves_so(clip, admin_client, tim, person):
    ana = person("ana")
    base = save_on(admin_client, clip, FIXED, None).get_json()
    save_on(admin_client, clip, FIXED[:3], base)
    assert confirm_speaker(tim, clip, "speaker_0", ana["id"]).status_code == 200
    resp = save_on(admin_client, clip, FIXED, {**base, "revision": 2})
    assert resp.status_code == 409 and resp.get_json()["saved_by"]["username"] == "tim"
    assert transcript(admin_client, clip)["speakers"][0]["name"] == "ana"


def test_naming_without_a_correction_answers_none(clip, admin_client, person):
    ana = person("ana")
    assert confirm_speaker(admin_client, clip, "speaker_0", ana["id"]).get_json()["correction"] is None
    assert save_on(admin_client, clip, FIXED, None).status_code == 201


def at_once(app, *calls):
    """Run the calls so that each has done all it can before the first may write: another
    connection holds SQLite's write lock until all of them wait for it, as when several
    server processes answer at the same moment. Returns the answers in order."""
    out = [None] * len(calls)

    def run(i, call):
        out[i] = call()

    path = app.config["SQLALCHEMY_DATABASE_URI"].removeprefix("sqlite:///")
    blocker = sqlite3.connect(path, isolation_level=None)
    blocker.execute("BEGIN IMMEDIATE")
    threads = [threading.Thread(target=run, args=(i, c)) for i, c in enumerate(calls)]
    try:
        for t in threads:
            t.start()
        time.sleep(1)
        assert out == [None] * len(calls)  # all of them are waiting
    finally:
        blocker.execute("ROLLBACK")
        blocker.close()
    for t in threads:
        t.join(30)
    return out


def test_of_two_saves_at_the_same_moment_one_is_refused(app, clip, admin_client, tim):
    base = None
    for ok in (201, 200):  # starting a Correction, then saving on it
        answers = at_once(app, lambda: save_on(admin_client, clip, FIXED[:3], base),
                          lambda: save_on(tim, clip, FIXED[:2], base))
        assert sorted(a.status_code for a in answers) == [ok, 409]
        won, lost = sorted(answers, key=lambda a: a.status_code)
        base = won.get_json()
        assert lost.get_json()["code"] == "correction_outdated"
        assert lost.get_json()["saved_by"] == base["saved_by"]
        assert transcript(admin_client, clip)["correction"] == base
        assert len(texts(admin_client, clip)) == (3 if base["saved_by"]["username"] == "admin" else 2)


def test_each_answer_carries_the_revision_of_its_own_save(app, clip, admin_client, tim):
    # An answer with the next save's revision would let its editor erase that save.
    cid = save(admin_client, clip, FIXED).get_json()["id"]
    for _ in range(3):
        before = transcript(admin_client, clip)["correction"]["revision"]
        answers = at_once(app, lambda: save(admin_client, clip, FIXED[:3], extends=cid),
                          lambda: save(tim, clip, FIXED[:2], extends=cid))
        metas = [a.get_json() for a in answers]
        assert sorted(m["revision"] for m in metas) == [before + 1, before + 2]
        assert [m["saved_by"]["username"] for m in metas] == ["admin", "tim"]


def test_names_given_at_the_same_moment_are_all_kept(app, clip, admin_client, tim, person):
    ana, ben = person("ana"), person("ben")
    save_on(admin_client, clip, FIXED, None)
    answers = at_once(app, lambda: confirm_speaker(admin_client, clip, "speaker_0", ana["id"]),
                      lambda: confirm_speaker(tim, clip, "speaker_1", ben["id"]))
    assert [a.status_code for a in answers] == [200, 200]
    assert sorted(a.get_json()["correction"]["revision"] for a in answers) == [2, 3]
    assert [s["name"] for s in transcript(admin_client, clip)["speakers"]] == ["ana", "ben"]


def test_clip_context_never_pairs_old_words_with_a_newer_revision(app, clip, admin_client, tim, monkeypatch):
    from fireshare.speakers import service
    base = save_on(admin_client, clip, FIXED, None).get_json()
    views = service.speaker_views

    def saved_meanwhile(*args):  # another process stores a save while the context is built
        t = threading.Thread(target=lambda: save_on(tim, clip, FIXED[:2], base))
        t.start()
        t.join()
        return views(*args)

    monkeypatch.setattr(service, "speaker_views", saved_meanwhile)
    read = transcript(admin_client, clip)
    monkeypatch.undo()
    assert (len(read["words"]), read["correction"]["revision"]) == (4, 1)
    assert transcript(admin_client, clip)["correction"]["revision"] == 2


def test_corrections_from_before_the_update_get_a_revision(app, clip, admin_client):
    from flask_migrate import downgrade, upgrade
    from fireshare import db
    cid = save(admin_client, clip, FIXED).get_json()["id"]
    with app.app_context():
        downgrade(directory=str(MIGRATIONS), revision="fork_013_drop_orphan_samples")
        db.session.remove()
        upgrade(directory=str(MIGRATIONS))
        db.session.remove()
    base = transcript(admin_client, clip)["correction"]
    assert (base["id"], base["revision"]) == (cid, 1)
    assert len(texts(admin_client, clip)) == 4
    assert save_on(admin_client, clip, FIXED[:2], base).get_json()["revision"] == 2
