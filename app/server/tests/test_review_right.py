"""Who may review a Clip: whoever may edit it, and whoever may upload if the Clip is their own,
not private, or they may see private Clips. Everything goes through HTTP, by session and by API
token; accounts hold exactly the permissions a test names."""
from types import SimpleNamespace

import pytest

from conftest import TWO, bearer
from test_api_token_routes import give_clip_to, make_user
from test_corrections import FIXED

CORRECTION = "/api/clips/{}/correction"
REVIEWED = "/api/clips/{}/reviewed"
SPEAKER = "/api/clips/{}/speakers/speaker_0"
BATCH = "/api/clips/review-states"
QUEUE = "/api/clips/awaiting-review"
ENRICHMENT = "/api/clips/{}/enrichment"
AUDIO = "/api/video/audio?id={}"
REFUSED = {"error": "Your account may not review this clip."}


@pytest.fixture
def account(app):
    """account(name, *permissions) -> {id, session, token}: `session` is a signed-in client,
    `token` calls the same routes with the account's API token and no session."""
    def make(name, *permissions):
        user_id, secret = make_user(app, name, permissions)
        session = app.test_client()
        assert session.post("/api/login", json={"username": name, "password": "pw-" + name}).status_code == 200
        token = app.test_client()
        token.environ_base["HTTP_AUTHORIZATION"] = bearer(secret)["Authorization"]
        return SimpleNamespace(id=user_id, session=session, token=token)
    return make


@pytest.fixture
def clip(enriched, admin_client):
    """clip(title, private=False, password=None) -> id of an admin's Clip that awaits review."""
    def make(title="a", private=False, password=None):
        vid = enriched(title, TWO, {})
        details = {"private": private, **({"password": password} if password else {})}
        assert admin_client.put(f"/api/video/details/{vid}", json=details).status_code == 201
        return vid
    return make


def review_calls(caller, vid, person_id):
    """Every review action on the Clip, in an order that works -> their status codes."""
    return [
        caller.put(SPEAKER.format(vid), json={"person_id": person_id}).status_code,
        caller.put(CORRECTION.format(vid), json={"extends": None, "words": FIXED, "persons": {}}).status_code,
        caller.put(SPEAKER.format(vid), json={"person_id": None}).status_code,  # now written into the Correction
        caller.put(REVIEWED.format(vid)).status_code,
        caller.delete(REVIEWED.format(vid)).status_code,
        caller.delete(CORRECTION.format(vid)).status_code,
    ]


ALLOWED = [200, 201, 200, 200, 200, 204]


def listed(caller, vid):
    clips = caller.post(BATCH, json={"video_ids": [vid]}).get_json()["clips"]
    return [c["video_id"] for c in clips] == [vid]


def queued(who):
    return [c["video_id"] for c in who.session.get(QUEUE).get_json()]


# (permissions, the Clip is the account's own, the Clip is private) -> may review
RIGHTS = [
    (["upload"], False, False, True),
    (["upload"], False, True, False),
    (["upload"], True, True, True),
    (["upload", "view_private"], False, True, True),
    (["edit_own"], True, True, True),
    (["edit_own"], False, False, False),
    (["edit_own", "view_private"], False, False, False),
    (["edit_any"], False, True, True),
    (["view_private"], False, False, False),
    (["view_private"], True, False, False),
    ([], False, False, False),
]


@pytest.mark.parametrize("permissions, own, private, allowed", RIGHTS)
def test_the_review_right(app, account, clip, person, permissions, own, private, allowed):
    vid = clip(private=private)
    ana = person("ana")["id"]
    who = account("someone", *permissions)
    if own:
        give_clip_to(app, vid, who.id)

    for caller in (who.session, who.token):
        assert listed(caller, vid) is allowed
        assert review_calls(caller, vid, ana) == (ALLOWED if allowed else [403] * 6)
        if not allowed:
            assert caller.put(REVIEWED.format(vid)).get_json() == REFUSED
    assert queued(who) == ([vid] if allowed else [])
    assert who.session.get(ENRICHMENT.format(vid)).get_json()["can_review"] is allowed
    assert who.session.get(AUDIO.format(vid)).status_code == (200 if allowed else 403)


def test_an_admin_may_review_everything(admin_client, clip, person):
    vid = clip(private=True)
    assert review_calls(admin_client, vid, person("ana")["id"]) == ALLOWED
    assert listed(admin_client, vid)


def test_an_unknown_clip_is_404_for_a_reviewer(account):
    who = account("reviewer", "upload")
    for caller in (who.session, who.token):
        assert review_calls(caller, "nosuchclip", None) == [404] * 6
    assert who.session.get(AUDIO.format("nosuchclip")).status_code == 404


def test_a_clip_no_account_uploaded_can_be_reviewed_unless_private(app, account, clip):
    public, private = clip("a"), clip("b", private=True)
    who = account("reviewer", "upload")
    for vid in (public, private):
        give_clip_to(app, vid, None)
    assert queued(who) == [public]


def test_a_media_password_does_not_block_a_reviewer(account, clip, person):
    vid = clip(password="secret-word")
    who = account("reviewer", "upload")
    for caller in (who.session, who.token):
        assert review_calls(caller, vid, person("ana" if caller is who.session else "ben")["id"]) == ALLOWED
    assert queued(who) == [vid]
    assert who.session.get(AUDIO.format(vid)).status_code == 200


def test_the_right_follows_the_clip_and_the_account_on_every_call(app, admin_client, account, clip):
    vid = clip()
    who = account("reviewer", "upload")
    assert who.token.put(REVIEWED.format(vid)).status_code == 200
    admin_client.put(f"/api/video/details/{vid}", json={"private": True})
    assert who.token.put(REVIEWED.format(vid)).status_code == 403


def test_reviewing_gives_no_other_right_over_the_clip(admin_client, account, clip):
    vid = clip()
    session = account("reviewer", "upload").session
    before = admin_client.get(f"/api/video/details/{vid}").get_json()

    for change in ({"title": "mine now"}, {"private": True}, {"start_time": 0.2, "end_time": 0.8}):
        assert session.put(f"/api/video/details/{vid}", json=change).status_code == 403
    assert session.post(f"/api/video/{vid}/poster/custom").status_code == 403
    assert session.delete(f"/api/video/{vid}/poster/custom").status_code == 403
    assert session.get(f"/api/video/{vid}/tonemap/frames").status_code == 403
    assert session.delete(f"/api/video/delete/{vid}").status_code == 403
    assert session.post(f"/api/clips/{vid}/scribe/force-rerun").status_code == 403
    assert session.put(f"/api/clips/{vid}/skipped").status_code == 403

    assert admin_client.get(f"/api/video/details/{vid}").get_json() == before
    assert session.get(ENRICHMENT.format(vid)).get_json()["can_edit"] is False


def test_the_uncut_original_still_needs_edit_rights(account, clip):
    vid = clip()
    reviewer, editor = account("reviewer", "upload").session, account("editor", "edit_any").session
    for session, original, raw in ((reviewer, 403, 403), (editor, 200, 200)):
        assert session.get(f"/api/video/original?id={vid}").status_code == original
        assert session.get("/api/video/nginx-auth-admin",
                           headers={"X-Fireshare-Video-Id": vid}).status_code == raw


def test_the_audio_extract_needs_a_signed_in_account(client, clip):
    assert client.get(AUDIO.format(clip())).status_code == 403
