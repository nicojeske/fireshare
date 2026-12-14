"""Read-only API tokens: admin management, Bearer auth on the library API, isolation."""
import pytest

from fireshare.library_api import tokens as tokens_module

TOKENS = "/api/admin/api-tokens"
CHECK = "/api/library/token-check"
CTX = "/api/library/clips/{}/context"
RANGE = "/api/library/clips/context?from=2000-01-01T00:00:00%2B00:00&to=2100-01-01T00:00:00%2B00:00"


@pytest.fixture(autouse=True)
def fresh_throttle():
    tokens_module._failures.clear()
    yield
    tokens_module._failures.clear()


@pytest.fixture
def mint(admin_client):
    def _mint(name="desktop"):
        resp = admin_client.post(TOKENS, json={"name": name})
        assert resp.status_code == 201
        return resp.get_json()["token"]
    return _mint


@pytest.fixture
def secret(mint):
    return mint()["secret"]


def bearer(raw):
    return {"Authorization": f"Bearer {raw}"}


@pytest.fixture
def private_clip(admin_client, make_clip, app):
    clip = make_clip("secret.mp4", color="purple", freq=777)
    with clip.open("rb") as f:
        assert admin_client.post("/api/upload", data={"file": (f, "secret.mp4")},
                                 content_type="multipart/form-data").status_code == 201
    from fireshare import db
    from fireshare.models import Video, VideoInfo
    with app.app_context():
        video = Video.query.first()
        VideoInfo.query.filter_by(video_id=video.video_id).one().private = True
        db.session.commit()
        return video.video_id


def test_admin_creates_token_secret_once_then_listed_with_prefix(admin_client):
    created = admin_client.post(TOKENS, json={"name": "laptop"}).get_json()["token"]
    assert created["secret"].startswith("fsr_")
    listing = admin_client.get(TOKENS).get_json()["tokens"]
    assert [t["name"] for t in listing] == ["laptop"]
    entry = listing[0]
    assert "secret" not in entry and "token_hash" not in entry
    assert created["secret"].startswith(entry["prefix"]) and entry["prefix"] != created["secret"]
    assert entry["created_by"] == "admin"
    assert entry["created_at"] and entry["last_used_at"] is None and entry["revoked_at"] is None


def test_valid_token_reads_private_clip_and_updates_last_used(client, admin_client, secret, private_clip):
    ctx = client.get(CTX.format(private_clip), headers=bearer(secret))
    assert ctx.status_code == 200 and ctx.get_json()["clip"]["id"] == private_clip
    assert client.get(RANGE, headers=bearer(secret)).get_json()[0]["clip"]["id"] == private_clip
    assert admin_client.get(TOKENS).get_json()["tokens"][0]["last_used_at"] is not None


def test_token_check_returns_versions(client, secret):
    body = client.get(CHECK, headers=bearer(secret)).get_json()
    assert body["server_version"] and body["min_client_version"]


def test_unknown_revoked_and_upload_tokens_refused(client, admin_client, user_client, app, secret):
    assert client.get(CHECK, headers=bearer("fsr_nope")).status_code == 401
    token_id = admin_client.get(TOKENS).get_json()["tokens"][0]["id"]
    assert client.get(CHECK, headers=bearer(secret)).status_code == 200
    assert admin_client.delete(f"{TOKENS}/{token_id}").status_code == 200
    assert client.get(CHECK, headers=bearer(secret)).status_code == 401
    assert admin_client.get(TOKENS).get_json()["tokens"][0]["revoked_at"]

    upload_secret = user_client.post("/api/account/upload-tokens", json={"name": "u"}).get_json()["token"]["secret"]
    assert client.get(CHECK, headers=bearer(upload_secret)).status_code == 401


def test_read_only_token_refused_on_write_routes(client, secret, private_clip, make_clip):
    h = bearer(secret)
    clip = make_clip("x.mp4", color="orange", freq=900)
    with clip.open("rb") as f:
        assert client.post("/api/upload/token", headers=h, data={"file": (f, "x.mp4")},
                           content_type="multipart/form-data").status_code == 401
    assert client.put(f"/api/video/details/{private_clip}", headers=h, json={"title": "x"}).status_code in (401, 403)
    assert client.delete(f"/api/video/delete/{private_clip}", headers=h).status_code in (401, 403)
    assert client.get(TOKENS, headers=h).status_code in (401, 403)
    assert client.post(TOKENS, headers=h, json={}).status_code in (401, 403)


def test_repeated_bad_tokens_are_throttled(client, secret):
    for _ in range(tokens_module._MAX_FAILURES):
        assert client.get(CHECK, headers=bearer("fsr_bad")).status_code == 401
    throttled = client.get(CHECK, headers=bearer("fsr_bad"))
    assert throttled.status_code == 429 and throttled.headers["Retry-After"]
    assert client.get(CHECK, headers=bearer(secret)).status_code == 429


def test_non_admins_cannot_manage_tokens(client, user_client, admin_client):
    token_id = admin_client.post(TOKENS, json={}).get_json()["token"]["id"]
    assert user_client.get(TOKENS).status_code == 403
    assert user_client.post(TOKENS, json={"name": "x"}).status_code == 403
    assert user_client.delete(f"{TOKENS}/{token_id}").status_code == 403
    assert client.get(TOKENS).status_code in (401, 403)
