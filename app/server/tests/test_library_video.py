"""Library video download: copy=preview|source, Range, ETag, trim offset header."""
from werkzeug.security import generate_password_hash

from fireshare import db
from fireshare.models import VideoInfo
from tests.test_api_tokens import bearer, fresh_throttle, mint  # noqa: F401  (fixtures)
from tests.test_library_api import upload  # noqa: F401  (fixture)

URL = "/api/library/clips/{}/video"
OFFSET = "X-Fireshare-Trim-Offset"


def derived(app, vid):
    d = app.config["PATHS"]["processed"] / "derived" / vid
    d.mkdir(parents=True, exist_ok=True)
    return d


def source_bytes(app, vid):
    links = app.config["PATHS"]["processed"] / "video_links"
    return next(links.glob(f"{vid}.*")).read_bytes()


def set_info(app, vid, **fields):
    with app.app_context():
        info = VideoInfo.query.filter_by(video_id=vid).one()
        for k, v in fields.items():
            setattr(info, k, v)
        db.session.commit()


def test_source_returns_original_with_zero_offset(admin_client, app, upload):
    vid = upload("a")
    resp = admin_client.get(URL.format(vid) + "?copy=source")
    assert resp.status_code == 200
    assert resp.data == source_bytes(app, vid)
    assert resp.headers[OFFSET] == "0"
    assert resp.headers["Content-Length"] == str(len(resp.data))
    assert resp.headers["ETag"]


def test_preview_falls_back_to_source_when_no_1080p(admin_client, app, upload):
    vid = upload("a")
    set_info(app, vid, has_crop=True, start_time=2.5, end_time=4.0)
    resp = admin_client.get(URL.format(vid) + "?copy=preview")
    assert resp.data == source_bytes(app, vid)
    assert resp.headers[OFFSET] == "0"  # uncut original starts at source second 0


def test_source_of_trimmed_clip_has_zero_offset(admin_client, app, upload):
    vid = upload("a")
    set_info(app, vid, has_crop=True, start_time=2.5, end_time=4.0)
    resp = admin_client.get(URL.format(vid) + "?copy=source")
    assert resp.data == source_bytes(app, vid)
    assert resp.headers[OFFSET] == "0"


def test_preview_serves_1080p_cut_from_crop_with_start_time_offset(admin_client, app, upload):
    vid = upload("a")
    (derived(app, vid) / f"{vid}-1080p.mp4").write_bytes(b"fake1080p" * 100)
    set_info(app, vid, has_crop=True, start_time=2.5, end_time=4.0)
    resp = admin_client.get(URL.format(vid) + "?copy=preview")
    assert resp.data == b"fake1080p" * 100
    assert resp.headers[OFFSET] == "2.5"


def test_preview_1080p_of_untrimmed_clip_has_zero_offset(admin_client, app, upload):
    vid = upload("a")
    (derived(app, vid) / f"{vid}-1080p.mp4").write_bytes(b"x" * 50)
    set_info(app, vid, has_crop=False, start_time=None)
    resp = admin_client.get(URL.format(vid) + "?copy=preview")
    assert resp.data == b"x" * 50
    assert resp.headers[OFFSET] == "0"


def test_copy_defaults_to_preview_and_rejects_unknown(admin_client, upload):
    vid = upload("a")
    assert admin_client.get(URL.format(vid)).status_code == 200
    assert admin_client.get(URL.format(vid) + "?copy=nope").status_code == 400
    assert admin_client.get(URL.format("missing") + "?copy=source").status_code == 404


def test_range_request_returns_206(admin_client, app, upload):
    vid = upload("a")
    data = source_bytes(app, vid)
    resp = admin_client.get(URL.format(vid) + "?copy=source", headers={"Range": "bytes=10-19"})
    assert resp.status_code == 206
    assert resp.data == data[10:20]
    assert resp.headers["Content-Range"] == f"bytes 10-19/{len(data)}"
    assert resp.headers[OFFSET] == "0"


def test_etag_stable_and_changes_with_file(admin_client, app, upload):
    vid = upload("a")
    f = derived(app, vid) / f"{vid}-1080p.mp4"
    f.write_bytes(b"one" * 10)
    url = URL.format(vid) + "?copy=preview"
    e1 = admin_client.get(url).headers["ETag"]
    assert admin_client.get(url).headers["ETag"] == e1
    assert admin_client.get(url, headers={"If-None-Match": e1}).status_code == 304
    f.write_bytes(b"two-longer" * 10)
    assert admin_client.get(url).headers["ETag"] != e1


def test_password_protected_clip_downloads_without_password(admin_client, client, app, upload, mint):
    vid = upload("a")
    set_info(app, vid, password_hash=generate_password_hash("pw"))
    resp = client.get(URL.format(vid) + "?copy=source", headers=bearer(mint()["secret"]))
    assert resp.status_code == 200


def test_read_token_allowed_and_others_refused(admin_client, user_client, client, upload, mint):
    vid = upload("a")
    url = URL.format(vid) + "?copy=source"
    assert client.get(url).status_code == 401
    token = mint()
    assert client.get(url, headers=bearer(token["secret"])).status_code == 200
    assert admin_client.delete(f"/api/admin/api-tokens/{token['id']}").status_code == 200
    assert client.get(url, headers=bearer(token["secret"])).status_code == 401
    up = user_client.post("/api/account/upload-tokens", json={"name": "u"}).get_json()["token"]["secret"]
    assert client.get(url, headers=bearer(up)).status_code == 401
