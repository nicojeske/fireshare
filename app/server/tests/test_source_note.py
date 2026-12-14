"""SteamReplay upload contract: recordedAt and Source Note on the token upload routes."""
import io

import pytest

CTX = "/api/library/clips/{}/context"


@pytest.fixture
def auth(user_client):
    resp = user_client.post("/api/account/upload-tokens", json={"name": "t"})
    assert resp.status_code == 201
    return {"Authorization": f"Bearer {resp.get_json()['token']['secret']}"}


def _videos(admin_client):
    return admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"]


def _plain(client, auth, clip, **fields):
    with clip.open("rb") as f:
        return client.post("/api/upload/token", headers=auth, content_type="multipart/form-data",
                           data={"file": (f, clip.name), **fields})


def _ctx(admin_client):
    vids = _videos(admin_client)
    assert len(vids) == 1
    return admin_client.get(CTX.format(vids[0]["video_id"])).get_json(), vids[0]["video_id"]


def test_plain_upload_stores_recorded_at_and_source_note(client, admin_client, auth, make_clip):
    resp = _plain(client, auth, make_clip("a.mp4"), recordedAt="2026-03-04T12:30:00+02:00",
                  kind="highlight", reason="triple kill", quote="no way")
    assert resp.status_code == 201
    ctx, _ = _ctx(admin_client)
    assert ctx["clip"]["recorded_at"] == "2026-03-04T10:30:00+00:00"
    assert ctx["clip"]["time_source"] == "recorded"
    assert ctx["hints"] == {"kind": "highlight", "reason": "triple kill", "quote": "no way"}


def test_single_field_source_note(client, admin_client, auth, make_clip):
    assert _plain(client, auth, make_clip("a.mp4"), reason="clutch").status_code == 201
    ctx, _ = _ctx(admin_client)
    assert ctx["hints"] == {"kind": None, "reason": "clutch", "quote": None}


def test_upload_without_new_fields_unchanged(client, admin_client, auth, make_clip):
    assert _plain(client, auth, make_clip("a.mp4")).status_code == 201
    ctx, _ = _ctx(admin_client)
    assert ctx["hints"] is None


def test_blank_fields_store_no_note(client, admin_client, auth, make_clip):
    assert _plain(client, auth, make_clip("a.mp4"), kind=" ", reason="", quote="").status_code == 201
    ctx, _ = _ctx(admin_client)
    assert ctx["hints"] is None


def test_invalid_recorded_at_is_400_and_stores_nothing(client, admin_client, auth, make_clip):
    resp = _plain(client, auth, make_clip("a.mp4"), recordedAt="yesterday", reason="x")
    assert resp.status_code == 400
    assert _videos(admin_client) == []


def test_chunked_upload_reads_fields_from_completing_request(client, admin_client, auth, make_clip):
    data = make_clip("c.mp4").read_bytes()
    half = len(data) // 2
    base = {"totalChunks": "2", "checkSum": "abc", "fileName": "c.mp4", "fileSize": str(len(data))}
    r1 = client.post("/api/upload/token/chunked", headers=auth, content_type="multipart/form-data",
                     data={**base, "chunkPart": "1", "blob": (io.BytesIO(data[:half]), "b")})
    assert r1.status_code == 202
    r2 = client.post("/api/upload/token/chunked", headers=auth, content_type="multipart/form-data",
                     data={**base, "chunkPart": "2", "blob": (io.BytesIO(data[half:]), "b"),
                           "recordedAt": "2026-03-04T10:30:00Z", "quote": "gg"})
    assert r2.status_code == 201
    ctx, _ = _ctx(admin_client)
    assert ctx["clip"]["time_source"] == "recorded"
    assert ctx["clip"]["recorded_at"] == "2026-03-04T10:30:00+00:00"
    assert ctx["hints"] == {"kind": None, "reason": None, "quote": "gg"}


def test_deleting_clip_removes_source_note(client, admin_client, auth, make_clip):
    assert _plain(client, auth, make_clip("a.mp4"), reason="x").status_code == 201
    _, vid = _ctx(admin_client)
    assert admin_client.delete(f"/api/video/delete/{vid}").status_code == 200
    # The same bytes uploaded again without a note must not inherit the old one.
    assert _plain(client, auth, make_clip("a.mp4")).status_code == 201
    ctx, _ = _ctx(admin_client)
    assert ctx["hints"] is None


def test_recorded_at_without_offset_is_400_and_stores_nothing(client, admin_client, auth, make_clip):
    resp = _plain(client, auth, make_clip("a.mp4"), recordedAt="2026-03-04T10:30:00", reason="x")
    assert resp.status_code == 400
    assert _videos(admin_client) == []


def _scan_again(app, *args):
    from click.testing import CliRunner
    from fireshare import cli as cli_module
    (path,) = list(app.config["PATHS"]["video"].rglob("*.mp4"))
    return CliRunner().invoke(cli_module.cli, ["scan-video", f"--path={path}", *args])


def test_scan_video_cli_requires_an_offset_on_recorded_at(app, client, admin_client, auth, make_clip):
    assert _plain(client, auth, make_clip("a.mp4")).status_code == 201
    result = _scan_again(app, "--recorded-at=2026-03-04T10:30:00")
    assert result.exit_code != 0
    result = _scan_again(app, "--recorded-at=2026-03-04T10:30:00+01:00")
    assert result.exit_code == 0, result.output
    ctx, _ = _ctx(admin_client)
    assert ctx["clip"]["recorded_at"] == "2026-03-04T09:30:00+00:00"


def test_rescan_without_a_note_keeps_the_existing_one_and_a_new_note_replaces_it(
        app, client, admin_client, auth, make_clip):
    assert _plain(client, auth, make_clip("a.mp4"), reason="clutch", quote="gg").status_code == 201
    assert _scan_again(app).exit_code == 0
    ctx, _ = _ctx(admin_client)
    assert ctx["hints"] == {"kind": None, "reason": "clutch", "quote": "gg"}
    result = _scan_again(app, '--source-note={"reason": "ace"}')
    assert result.exit_code == 0, result.output
    ctx, _ = _ctx(admin_client)
    assert ctx["hints"] == {"kind": None, "reason": "ace", "quote": None}
