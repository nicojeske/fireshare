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


def test_an_outdated_refusal_says_whether_the_callers_own_account_saved_last(clip, admin_client, tim):
    assert save_on(admin_client, clip, FIXED, None).status_code == 201
    assert save_on(tim, clip, FIXED[:3], None).get_json()["by_you"] is False
    assert save_on(admin_client, clip, FIXED[:3], None).get_json()["by_you"] is True


def test_naming_into_a_correction_says_whose_save_it_wrote_over(clip, admin_client, tim, person):
    ana = person("Ana")
    assert save_on(admin_client, clip, FIXED, None).status_code == 201
    first = confirm_speaker(tim, clip, "speaker_0", ana["id"]).get_json()
    assert first["previous_saved_by"]["username"] == "admin"
    # The last save is now the caller's own: nobody else to name.
    assert confirm_speaker(tim, clip, "speaker_1", ana["id"]).get_json()["previous_saved_by"] is None


def test_naming_without_a_correction_wrote_over_nobody(clip, admin_client, person):
    answer = confirm_speaker(admin_client, clip, "speaker_0", person("Ana")["id"]).get_json()
    assert answer["previous_saved_by"] is None


# --- Revert to Scribe states what it is based on ----------------------------------------------

def revert_on(client, vid, **query):
    return client.delete(CORRECTION.format(vid), query_string=query)


def test_an_outdated_revert_is_refused_like_a_save_and_deletes_nothing(clip, admin_client, tim):
    base = save_on(admin_client, clip, FIXED, None).get_json()
    theirs = save_on(tim, clip, FIXED[:3], base).get_json()
    refused = revert_on(admin_client, clip, extends=base["id"], revision=base["revision"])
    assert refused.status_code == 409
    body = refused.get_json()
    assert body.pop("error") and body.pop("code") == "correction_outdated" and body.pop("by_you") is False
    assert body == theirs
    assert transcript(admin_client, clip)["correction"] == theirs
    assert revert_on(admin_client, clip, extends=theirs["id"], revision=theirs["revision"]).status_code == 204
    assert transcript(admin_client, clip)["correction"] is None


def test_a_revert_of_a_replaced_correction_is_refused_although_the_revision_matches(clip, admin_client, tim):
    base = save_on(admin_client, clip, FIXED, None).get_json()
    assert tim.delete(CORRECTION.format(clip)).status_code == 204
    save_on(tim, clip, FIXED[:3], None)
    assert revert_on(admin_client, clip, extends=base["id"], revision=base["revision"]).status_code == 409
    assert revert_on(admin_client, clip, revision="null").status_code == 409
    assert transcript(admin_client, clip)["correction"] is not None


def test_a_revert_of_a_correction_already_gone_stays_204(clip, admin_client):
    base = save_on(admin_client, clip, FIXED, None).get_json()
    assert revert_on(admin_client, clip).status_code == 204
    assert revert_on(admin_client, clip, extends=base["id"], revision=base["revision"]).status_code == 204


@pytest.mark.parametrize("revision", ["", "one", "1.5", "-1"])
def test_a_malformed_revert_revision_is_400_and_deletes_nothing(clip, admin_client, revision):
    save_on(admin_client, clip, FIXED, None)
    assert revert_on(admin_client, clip, revision=revision).status_code == 400
    assert transcript(admin_client, clip)["correction"] is not None


# --- a name given by someone else survives the first Correction -------------------------------

def named(client, vid):
    return {s["label"]: s["person_id"] for s in transcript_speakers(client, vid) if s["status"] == "confirmed"}


def transcript_speakers(client, vid):
    return client.get(CONTEXT.format(vid)).get_json()["transcript"]["speakers"]


@pytest.mark.parametrize("revision_stated", [True, False], ids=["website", "older SteamReplay"])
def test_a_name_given_before_the_first_save_is_kept(clip, admin_client, tim, person, revision_stated):
    ana = person("Ana")
    confirm_speaker(tim, clip, "speaker_0", ana["id"])  # after the saver loaded the Clip
    body = {"extends": None, "words": FIXED, "persons": {}}
    if revision_stated:
        body["revision"] = None
    answer = admin_client.put(CORRECTION.format(clip), json=body)
    assert answer.status_code == 201
    assert answer.get_json()["kept_persons"] == {"speaker_0": ana["id"]}
    assert named(admin_client, clip) == {"speaker_0": ana["id"]}


def test_a_name_given_after_the_first_save_is_written_into_it_and_the_next_save_is_refused(
        clip, admin_client, tim, person):
    ana = person("Ana")
    base = save_on(admin_client, clip, FIXED, None).get_json()
    assert "kept_persons" not in base
    assert confirm_speaker(tim, clip, "speaker_0", ana["id"]).status_code == 200
    assert save_on(admin_client, clip, FIXED[:3], base).status_code == 409
    assert named(admin_client, clip) == {"speaker_0": ana["id"]}


@pytest.mark.parametrize("sent", ["cleared", "changed"])
def test_the_savers_own_clearing_or_change_of_a_name_wins(clip, admin_client, tim, person, sent):
    ana, ben = person("Ana"), person("Ben")
    confirm_speaker(tim, clip, "speaker_0", ana["id"])
    theirs = None if sent == "cleared" else ben["id"]
    answer = save_on(admin_client, clip, FIXED, None, {"speaker_0": theirs})
    assert answer.status_code == 201 and "kept_persons" not in answer.get_json()
    assert named(admin_client, clip) == ({} if theirs is None else {"speaker_0": theirs})


def test_a_name_of_a_speaker_the_first_save_leaves_without_words_is_not_kept(clip, admin_client, tim, person):
    confirm_speaker(tim, clip, "speaker_1", person("Ana")["id"])
    only_first = [w for w in FIXED if w["speaker"] == "speaker_0"]
    assert save_on(admin_client, clip, only_first, None).status_code == 201
    assert [s["label"] for s in transcript_speakers(admin_client, clip)] == ["speaker_0"]
