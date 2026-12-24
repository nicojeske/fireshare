"""The API token (`fsk_`) on the Transcript and review routes, and the batch review-state route.
Everything goes through HTTP; the token's owner holds no `upload` permission."""
import json

import pytest
from werkzeug.security import generate_password_hash

from conftest import TWO, bearer, mark_reviewed, run_enrichment
from test_corrections import FIXED, word

CORRECTION = "/api/clips/{}/correction"
REVIEWED = "/api/clips/{}/reviewed"
SPEAKERS = "/api/clips/{}/speakers"
CONTEXT = "/api/clips/{}/context"
BATCH = "/api/clips/review-states"


def make_user(app, name, perms):
    """(user id, raw API token) of a non-admin holding exactly `perms`."""
    from fireshare import db
    from fireshare.api.upload_tokens import mint_token
    from fireshare.models import User
    with app.app_context():
        user = User(username=name, admin=False, permissions=json.dumps(list(perms)),
                    password=generate_password_hash("pw-" + name, method="pbkdf2:sha256"))
        db.session.add(user)
        db.session.commit()
        return user.id, mint_token(user, "steamreplay")["secret"]


def give_clip_to(app, video_id, user_id):
    from fireshare import db
    from fireshare.models import Video
    with app.app_context():
        Video.query.filter_by(video_id=video_id).one().uploaded_by = user_id
        db.session.commit()


@pytest.fixture
def editor(app):
    """Token of an account that may edit any clip but cannot upload."""
    return bearer(make_user(app, "editor", ["edit_any"])[1])


@pytest.fixture
def clip(enriched):
    return enriched("a", TWO, {})


def save_body(extends=None):
    return {"extends": extends, "words": FIXED, "persons": {}}


def test_token_without_upload_permission_calls_every_listed_route(client, editor, clip, person):
    assert client.get(CONTEXT.format(clip), headers=editor).status_code == 200
    speakers = client.get(SPEAKERS.format(clip), headers=editor)
    assert speakers.status_code == 200 and "persons" in speakers.get_json()
    saved = client.put(CORRECTION.format(clip), headers=editor, json=save_body())
    assert saved.status_code == 201
    pid = person("lukas")["id"]
    named = client.put(SPEAKERS.format(clip) + "/speaker_0", headers=editor, json={"person_id": pid})
    assert named.status_code == 200 and named.get_json()["person_id"] == pid
    assert client.put(REVIEWED.format(clip), headers=editor).get_json()["state"] == "reviewed"
    assert client.delete(REVIEWED.format(clip), headers=editor).get_json()["state"] == "awaiting_review"
    assert client.delete(CORRECTION.format(clip), headers=editor).status_code == 204
    batch = client.post(BATCH, headers=editor, json={"video_ids": [clip]})
    assert batch.status_code == 200


def test_acting_user_is_the_token_owner(client, editor, clip):
    body = client.put(CORRECTION.format(clip), headers=editor, json=save_body()).get_json()
    assert body["saved_by"]["username"] == "editor"


def test_token_refused_on_a_clip_its_owner_may_not_review(app, client, clip):
    _, other = make_user(app, "other", ["edit_own"])
    h = bearer(other)
    assert client.get(CONTEXT.format(clip), headers=h).status_code == 403
    assert client.get(SPEAKERS.format(clip), headers=h).status_code == 403
    assert client.put(CORRECTION.format(clip), headers=h, json=save_body()).status_code == 403
    assert client.delete(CORRECTION.format(clip), headers=h).status_code == 403
    assert client.put(REVIEWED.format(clip), headers=h).status_code == 403
    assert client.delete(REVIEWED.format(clip), headers=h).status_code == 403
    assert client.put(SPEAKERS.format(clip) + "/speaker_0", headers=h, json={"person_id": None}).status_code == 403
    assert client.get(CONTEXT.format(clip), headers=h).get_json() == {"error": "Your account may not review this clip."}


def test_the_review_right_is_rechecked_on_every_call(app, client, clip):
    user_id, secret = make_user(app, "own", ["edit_own"])
    h = bearer(secret)
    assert client.get(CONTEXT.format(clip), headers=h).status_code == 403
    give_clip_to(app, clip, user_id)
    assert client.get(CONTEXT.format(clip), headers=h).status_code == 200
    give_clip_to(app, clip, None)
    assert client.get(CONTEXT.format(clip), headers=h).status_code == 403


def test_unknown_clip_is_404_for_a_token(client, editor):
    for resp in (client.get(CONTEXT.format("nope"), headers=editor),
                 client.put(REVIEWED.format("nope"), headers=editor),
                 client.put(CORRECTION.format("nope"), headers=editor, json=save_body())):
        assert resp.status_code == 404 and resp.get_json() == {"error": "Clip not found."}


def test_bad_or_missing_tokens_are_401_json(client, clip):
    assert client.put(REVIEWED.format(clip)).status_code == 401
    bad = client.put(REVIEWED.format(clip), headers=bearer("fsk_nope"))
    assert bad.status_code == 401 and bad.get_json() == {"error": "Invalid API token."}
    assert client.put(REVIEWED.format(clip), headers=bearer("fsr_nope")).status_code == 401


def test_read_only_library_token_gains_no_write_route(client, clip, mint):
    assert client.put(REVIEWED.format(clip), headers=bearer(mint()["secret"])).status_code == 401


def test_disabled_owner_stops_the_token(app, client, clip):
    user_id, secret = make_user(app, "gone", ["edit_any"])
    from fireshare import db
    from fireshare.models import User
    with app.app_context():
        db.session.get(User, user_id).disabled = True
        db.session.commit()
    assert client.get(CONTEXT.format(clip), headers=bearer(secret)).status_code == 401


def test_token_is_refused_on_unlisted_routes(client, editor, clip):
    h = editor
    assert client.get("/api/videos", headers=h).status_code in (401, 403)
    assert client.get(f"/api/clips/{clip}/enrichment", headers=h).status_code == 401
    assert client.post("/api/admin/enrichment/rerun", headers=h, json={"video_ids": [clip]}).status_code in (401, 403)
    assert client.delete(f"/api/video/delete/{clip}", headers=h).status_code in (401, 403)


def test_token_does_not_start_a_session(client, editor, clip):
    assert client.get(CONTEXT.format(clip), headers=editor).status_code == 200
    assert client.get(CONTEXT.format(clip)).status_code == 401


def test_session_users_are_unchanged(admin_client, clip):
    assert admin_client.get(CONTEXT.format(clip)).status_code == 200
    assert admin_client.put(REVIEWED.format(clip)).status_code == 200


def test_the_token_route_list_is_explicit(app):
    """Adding the token to a route is a deliberate act: the set of routes is pinned here,
    so Skip review and a forced re-run cannot pick it up by accident."""
    accepted = sorted(
        (rule.rule, method)
        for rule in app.url_map.iter_rules()
        for method in rule.methods - {"HEAD", "OPTIONS"}
        if getattr(app.view_functions[rule.endpoint], "accepts_api_token", False))
    assert accepted == sorted([
        ("/api/clips/<video_id>/context", "GET"),
        ("/api/clips/<video_id>/speakers", "GET"),
        ("/api/clips/<video_id>/speakers/<label>", "PUT"),
        ("/api/clips/<video_id>/correction", "PUT"),
        ("/api/clips/<video_id>/correction", "DELETE"),
        ("/api/clips/<video_id>/reviewed", "PUT"),
        ("/api/clips/<video_id>/reviewed", "DELETE"),
        ("/api/clips/<video_id>/reviewing", "PUT"),
        ("/api/clips/<video_id>/reviewing", "DELETE"),
        ("/api/clips/review-states", "POST"),
        ("/api/clips/awaiting-review", "GET"),
        ("/api/clips/<video_id>/review-video", "GET"),
        ("/api/voices/identify", "POST"),
    ])


# --- batch review-state route -------------------------------------------------------------

def test_batch_returns_scribe_review_and_correction_per_reviewable_clip(enriched, client, editor, admin_client):
    a = enriched("a", TWO, {})
    b = enriched("b", TWO, {})
    admin_client.put(CORRECTION.format(b), json=save_body())
    mark_reviewed_state = admin_client.put(REVIEWED.format(b)).get_json()["state"]
    assert mark_reviewed_state == "reviewed"
    resp = client.post(BATCH, headers=editor, json={"video_ids": [a, b, "ghost"]})
    assert resp.status_code == 200
    assert resp.get_json() == {"token_queue": True, "clips": [
        {"video_id": a, "scribe_status": "done", "review_state": "awaiting_review", "has_correction": False},
        {"video_id": b, "scribe_status": "done", "review_state": "reviewed", "has_correction": True},
    ]}


def test_batch_leaves_out_clips_the_caller_may_not_review(app, enriched, client, admin_client):
    a = enriched("a", TWO, {})
    b = enriched("b", TWO, {})
    user_id, secret = make_user(app, "own", ["edit_own"])
    give_clip_to(app, b, user_id)
    ids = client.post(BATCH, headers=bearer(secret), json={"video_ids": [a, b]}).get_json()["clips"]
    assert [c["video_id"] for c in ids] == [b]


def test_batch_reports_a_clip_without_scribe_or_review_state_as_null(app, upload_clip, client, editor):
    vid = upload_clip("plain")  # Enrichment off: no step rows, no review row
    (entry,) = client.post(BATCH, headers=editor, json={"video_ids": [vid]}).get_json()["clips"]
    assert entry == {"video_id": vid, "scribe_status": None, "review_state": None, "has_correction": False}


def test_batch_also_answers_a_session(admin_client, clip):
    resp = admin_client.post(BATCH, json={"video_ids": [clip]})
    assert [c["video_id"] for c in resp.get_json()["clips"]] == [clip]


def test_batch_rejects_a_malformed_body(admin_client, client):
    for body in ({}, {"video_ids": "x"}, {"video_ids": [1]}, {"video_ids": ["a"] * 501}):
        resp = admin_client.post(BATCH, json=body)
        assert resp.status_code == 400 and "error" in resp.get_json()
    assert client.post(BATCH, json={"video_ids": []}).status_code == 401
    assert admin_client.post(BATCH, json={"video_ids": []}).get_json() == {"token_queue": True, "clips": []}


def test_token_is_refused_on_skip_review(client, editor, clip, admin_client):
    # even a token whose owner is an admin: Skip review is a web action
    skip = "/api/clips/{}/skipped".format(clip)
    assert client.put(skip, headers=editor).status_code in (401, 403)
    from fireshare.api.upload_tokens import mint_token
    from fireshare.models import User
    with admin_client.application.app_context():
        secret = mint_token(User.query.filter_by(admin=True).first(), "admin")["secret"]
    assert client.put(skip, headers=bearer(secret)).status_code in (401, 403)
    assert admin_client.put(skip).status_code == 200


def test_a_token_call_fetches_the_clip_once(app, client, editor, clip):
    from sqlalchemy import event
    from fireshare import db
    with app.app_context():
        engine = db.engine
    seen = []

    def count(conn, cursor, statement, *rest):
        flat = statement.replace("\n", " ")
        if " FROM video " in flat and "WHERE video.video_id = ?" in flat:  # a lookup by clip id
            seen.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        assert client.put(REVIEWED.format(clip), headers=editor).status_code == 200
        assert client.get(SPEAKERS.format(clip), headers=editor).status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert len(seen) == 2  # one per request, the token check and the view sharing it
