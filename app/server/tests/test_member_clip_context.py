"""Member read path: any logged-in member can fetch a Clip Context at /api/clips/<id>/context."""
KEYS = {"clip", "transcript", "visual", "audio_cues", "steps", "hints", "used_in", "review"}
URL = "/api/clips/{}/context"


def test_member_gets_clip_context(user_client, upload_clip):
    vid = upload_clip("hello")
    resp = user_client.get(URL.format(vid))
    assert resp.status_code == 200
    ctx = resp.get_json()
    assert set(ctx) == KEYS
    assert ctx["clip"]["id"] == vid


def test_admin_gets_clip_context(admin_client, upload_clip):
    vid = upload_clip("hello")
    assert admin_client.get(URL.format(vid)).get_json()["clip"]["id"] == vid


def test_member_gets_context_of_private_clip(admin_client, user_client, upload_clip):
    vid = upload_clip("secret")
    resp = admin_client.put(f"/api/video/details/{vid}", json={"private": True})
    assert resp.status_code in (200, 201)
    assert user_client.get(URL.format(vid)).status_code == 200


def test_logged_out_gets_401(client, upload_clip):
    vid = upload_clip("hello")
    assert client.get(URL.format(vid)).status_code == 401


def test_unknown_clip_is_404(user_client):
    assert user_client.get(URL.format("nope")).status_code == 404
