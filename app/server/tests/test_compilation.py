"""Published Highlight Compilations: kept out of Enrichment and drafting, linked to the clips they use."""
import io

import pytest

from conftest import bearer, clip_context

RANGE = "/api/library/clips/context"
ALL_TIME = {"from": "2000-01-01T00:00:00Z", "to": "2100-01-01T00:00:00Z"}
BACKFILL = "/api/admin/enrichment/backfill"
RERUN = "/api/admin/enrichment/rerun"


@pytest.fixture
def auth(user_client):
    resp = user_client.post("/api/account/upload-tokens", json={"name": "highlights"})
    return bearer(resp.get_json()["token"]["secret"])


@pytest.fixture
def upload(client, auth, make_clip):
    """upload(name, **fields) -> response of a token upload; every name gives different bytes."""
    freqs = {}

    def _upload(name, **fields):
        freq = freqs.setdefault(name, 2000 + 50 * len(freqs))
        with make_clip(f"{name}.mp4", freq=freq).open("rb") as f:
            return client.post("/api/upload/token", headers=auth, content_type="multipart/form-data",
                               data={"file": (f, f"{name}.mp4"), **fields})
    return _upload


@pytest.fixture
def publish(upload):
    """publish(name, *clip_ids) -> video_id of a Highlight Compilation that uses those clips."""
    def _publish(name, *clip_ids):
        resp = upload(name, title=name, kind="highlight_compilation", reason="run 3, friday",
                      uses=",".join(clip_ids))
        assert resp.status_code == 201, resp.data
        return resp.get_json()["video_id"]
    return _publish


def listed(client, **kwargs):
    entries = client.get(RANGE, query_string=ALL_TIME, **kwargs).get_json()
    return {e["clip"]["id"]: e for e in entries}


def library_ids(client):
    return {v["video_id"] for v in client.get("/api/videos?sort=updated_at desc").get_json()["videos"]}


def test_token_upload_answers_with_the_new_video_id(admin_client, upload):
    video_id = upload("plain").get_json()["video_id"]
    assert library_ids(admin_client) == {video_id}


def test_compilation_is_not_enriched_but_other_uploads_are(admin_client, enrichment_keys, upload, publish):
    plain = upload("plain", kind="highlight").get_json()["video_id"]
    compilation = publish("reel", plain)
    assert clip_context(admin_client, plain)["steps"]["ebur128"]["status"] == "pending"
    assert clip_context(admin_client, compilation)["steps"] == {}
    assert clip_context(admin_client, compilation)["hints"]["kind"] == "highlight_compilation"


def test_backfill_and_rerun_leave_a_compilation_alone(admin_client, upload, publish, monkeypatch):
    plain = upload("plain").get_json()["video_id"]
    compilation = publish("reel", plain)
    monkeypatch.setenv("ELEVENLABS_API_KEY", "x")
    monkeypatch.setenv("OPENROUTER_API_KEY", "y")
    assert admin_client.post(BACKFILL).status_code == 200
    resp = admin_client.post(RERUN, json={"step": "ebur128", "video_ids": [compilation]})
    assert resp.status_code == 400 and compilation in resp.get_json()["error"]
    assert clip_context(admin_client, plain)["steps"] != {}
    assert clip_context(admin_client, compilation)["steps"] == {}


@pytest.mark.parametrize("module, function", [
    ("upload_tokens", "_reject_non_video"),  # the file is on disk, its Source Note is not saved yet
    ("upload", "_run_scan_command"),  # the Source Note is saved, the upload's own scan has not run
])
def test_compilation_first_indexed_by_a_scheduled_scan_is_not_enriched(
        admin_client, enrichment_keys, upload, publish, monkeypatch, module, function):
    import importlib
    from click.testing import CliRunner
    from fireshare import cli as cli_module
    plain = upload("plain").get_json()["video_id"]
    target = importlib.import_module(f"fireshare.api.{module}")
    original = getattr(target, function)

    def after_a_scheduled_scan(arg):
        result = CliRunner().invoke(cli_module.cli, ["scan-videos"], catch_exceptions=False)
        assert result.exit_code == 0, result.output
        return original(arg)

    monkeypatch.setattr(target, function, after_a_scheduled_scan)
    compilation = publish("reel", plain)
    assert clip_context(admin_client, compilation)["steps"] == {}
    assert clip_context(admin_client, plain)["steps"] != {}


def test_clip_listing_leaves_compilations_out(admin_client, upload, publish):
    plain = upload("plain").get_json()["video_id"]
    publish("reel", plain)
    assert set(listed(admin_client)) == {plain}


def test_used_clips_show_the_compilation_to_a_read_only_token(client, admin_client, mint, upload, publish):
    a, b, unused = (upload(n).get_json()["video_id"] for n in ("a", "b", "unused"))
    compilation = publish("reel", a, b, a)
    second = publish("second", a)
    token = bearer(mint()["secret"])

    expected = {"video_id": compilation, "title": "reel",
                "uploaded_at": clip_context(admin_client, compilation)["clip"]["uploaded_at"]}
    context = client.get(f"/api/library/clips/{b}/context", headers=token).get_json()
    assert context["used_in"] == [expected]
    entries = listed(client, headers=token)
    assert entries[b]["used_in"] == [expected]
    assert [u["video_id"] for u in entries[a]["used_in"]] == [compilation, second]
    assert entries[unused]["used_in"] == []


def test_deleting_the_compilation_removes_its_used_in_entries(admin_client, upload, publish):
    plain = upload("plain").get_json()["video_id"]
    compilation = publish("reel", plain)
    assert admin_client.delete(f"/api/video/delete/{compilation}").status_code == 200
    assert clip_context(admin_client, plain)["used_in"] == []
    # the same compilation published again without `uses` does not bring the old links back
    assert publish("reel") == compilation
    assert clip_context(admin_client, plain)["used_in"] == []


def test_unknown_used_clip_is_400_and_stores_nothing(admin_client, upload):
    plain = upload("plain").get_json()["video_id"]
    resp = upload("reel", kind="highlight_compilation", uses=f"{plain},nope")
    assert resp.status_code == 400 and b"nope" in resp.data
    assert library_ids(admin_client) == {plain}


def test_uses_without_the_compilation_source_note_is_ignored(admin_client, upload):
    plain = upload("plain").get_json()["video_id"]
    assert upload("other", kind="highlight", uses=plain).status_code == 201
    assert upload("another", uses="nope").status_code == 201
    assert clip_context(admin_client, plain)["used_in"] == []


def test_chunked_publish_links_its_clips(client, admin_client, auth, upload, make_clip):
    plain = upload("plain").get_json()["video_id"]
    data = make_clip("reel.mp4", freq=900).read_bytes()
    half = len(data) // 2
    for part, blob in ((1, data[:half]), (2, data[half:])):
        resp = client.post("/api/upload/token/chunked", headers=auth, content_type="multipart/form-data",
                           data={"totalChunks": "2", "checkSum": "reel", "fileName": "reel.mp4",
                                 "fileSize": str(len(data)), "chunkPart": str(part), "blob": (io.BytesIO(blob), "b"),
                                 "kind": "highlight_compilation", "uses": plain})
    assert resp.status_code == 201
    assert [u["video_id"] for u in clip_context(admin_client, plain)["used_in"]] == [resp.get_json()["video_id"]]
