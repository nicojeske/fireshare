"""Library read API: Clip Context with library facts, auth and the version gate."""
from datetime import datetime

import pytest

from fireshare.models import Video

CTX = "/api/library/clips/{}/context"
RANGE = "/api/library/clips/context"
KEYS = {"clip", "transcript", "visual", "audio_cues", "steps", "hints"}


@pytest.fixture
def upload(admin_client, make_clip):
    counter = iter(range(1000))

    def _upload(title="clip"):
        n = next(counter)
        clip = make_clip(f"{title}.mp4", duration=1.0, color=["red", "blue", "green", "yellow", "white"][n % 5],
                         freq=300 + 50 * n)
        with clip.open("rb") as f:
            assert admin_client.post("/api/upload", data={"file": (f, f"{title}.mp4")},
                                     content_type="multipart/form-data").status_code == 201
        videos = admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"]
        return next(v["video_id"] for v in videos if v["info"]["title"] == title)

    return _upload


@pytest.fixture
def set_times(app):
    def _set(video_id, recorded=None, created=None):
        with app.app_context():
            from fireshare import db
            v = Video.query.filter_by(video_id=video_id).one()
            v.recorded_at = recorded
            if created is not None:
                v.created_at = created
            db.session.commit()
    return _set


def test_admin_gets_clip_context_with_all_sections(admin_client, upload):
    vid = upload("hello")
    resp = admin_client.get(CTX.format(vid))
    assert resp.status_code == 200
    ctx = resp.get_json()
    assert set(ctx) == KEYS
    clip = ctx["clip"]
    assert clip["id"] == vid and clip["title"] == "hello"
    assert clip["recorder"] is None and clip["tags"] == []
    assert clip["uploader"]["username"] == "admin"
    assert clip["duration"] > 0
    assert {"start_time", "end_time", "recorded_at", "uploaded_at", "time_source", "game", "description"} <= set(clip)
    assert ctx["transcript"] == {} and ctx["visual"] == {} and ctx["audio_cues"] == []
    assert ctx["steps"] == {} and ctx["hints"] is None


def test_tags_have_person_flag_false(admin_client, upload):
    vid = upload("tagged")
    tag = admin_client.post("/api/tags", json={"name": "alice"})
    assert tag.status_code in (200, 201), tag.data
    tag_id = tag.get_json()["id"]
    r = admin_client.post(f"/api/videos/{vid}/tags", json={"tag_id": tag_id})
    assert r.status_code in (200, 201), r.data
    assert admin_client.get(CTX.format(vid)).get_json()["clip"]["tags"] == [{"name": "alice", "person": False}]


def test_non_admin_and_anonymous_are_refused(client, user_client, admin_client, upload):
    vid = upload()
    assert client.get(CTX.format(vid)).status_code == 401
    assert user_client.get(CTX.format(vid)).status_code == 403
    assert client.get(RANGE + "?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z").status_code == 401
    assert user_client.get(RANGE + "?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z").status_code == 403


def test_unknown_clip_is_404(admin_client):
    assert admin_client.get(CTX.format("nope")).status_code == 404


def test_time_range_matches_recorded_else_upload_time_inclusive(admin_client, upload, set_times):
    rec = upload("rec")
    up = upload("up")
    out = upload("out")
    set_times(rec, recorded=datetime(2026, 5, 1, 18, 0, 0), created=datetime(2020, 1, 1))
    set_times(up, recorded=None, created=datetime(2026, 5, 1, 20, 0, 0))
    set_times(out, recorded=datetime(2026, 5, 2, 0, 0, 1), created=datetime(2026, 5, 1, 19, 0, 0))

    # 20:00:00+02:00 == 18:00:00Z (inclusive start); 22:00+02:00 == 20:00Z (inclusive end)
    resp = admin_client.get(RANGE, query_string={"from": "2026-05-01T20:00:00+02:00",
                                                 "to": "2026-05-01T22:00:00+02:00"})
    assert resp.status_code == 200
    got = {c["clip"]["id"]: c["clip"]["time_source"] for c in resp.get_json()}
    assert got == {rec: "recorded", up: "uploaded"}


def test_time_range_validation(admin_client):
    assert admin_client.get(RANGE).status_code == 400
    assert admin_client.get(RANGE + "?from=2026-05-01T00:00:00&to=2026-05-02T00:00:00Z").status_code == 400
    assert admin_client.get(RANGE + "?from=junk&to=2026-05-02T00:00:00Z").status_code == 400


def test_unenriched_clips_are_included(admin_client, upload):
    vid = upload("plain")
    got = admin_client.get(RANGE + "?from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z").get_json()
    assert [c["clip"]["id"] for c in got] == [vid]
    assert set(got[0]) == KEYS


def test_client_version_gate(admin_client, upload):
    vid = upload()
    h = "X-Fireshare-Client-Version"
    assert admin_client.get(CTX.format(vid)).status_code == 200  # header absent
    assert admin_client.get(CTX.format(vid), headers={h: "99.0.0"}).status_code == 200
    old = admin_client.get(CTX.format(vid), headers={h: "0.0.1"})
    assert old.status_code == 426
    assert "upgrade" in old.get_json()["error"].lower()
    assert admin_client.get(RANGE + "?from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z",
                            headers={h: "0.0.1"}).status_code == 426
    assert admin_client.get(CTX.format(vid), headers={h: "abc"}).status_code == 400
