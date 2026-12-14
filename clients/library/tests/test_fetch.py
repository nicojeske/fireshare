"""fireshare-lib fetch and cache prune against the real app (seam 3)."""
import json
import threading
import time

import pytest

import fireshare_lib
from fireshare_lib import cli
from fireshare_lib.http import Client


def cache_dir(home):
    return home / ".cache" / "fireshare-lib" / "videos"


def source_file(app, video_id):
    p = app.config["PATHS"]["processed"] / "video_links"
    return next(p.glob(f"{video_id}.*")).resolve()


@pytest.fixture
def downloads(monkeypatch):
    """Count video GETs reaching the server (not HEADs)."""
    calls = []
    real = Client.request

    def spy(self, path, *a, **kw):
        if path.endswith("/video") and kw.get("method", "GET") == "GET":
            calls.append(path)
        return real(self, path, *a, **kw)

    monkeypatch.setattr(Client, "request", spy)
    return calls


def test_fetch_several_clips_prints_path_and_offset(credentials, upload, isolated_home, capsys):
    ids = [upload(f"clip{i}") for i in range(3)]
    code = cli.main(["fetch", *ids, "--copy", "source"])
    assert code == 0
    out = json.loads(capsys.readouterr().out)
    assert [r["id"] for r in out] == ids
    for r in out:
        assert r["path"] == str(cache_dir(isolated_home) / f"{r['id']}-source.mp4")
        assert r["trim_offset"] == 0
        assert (cache_dir(isolated_home) / f"{r['id']}-source.mp4").stat().st_size > 0


def test_fetch_runs_downloads_concurrently(credentials, upload, monkeypatch):
    ids = [upload(f"par{i}") for i in range(3)]
    real = Client.request
    barrier = threading.Barrier(3, timeout=5)

    def spy(self, path, *a, **kw):
        if path.endswith("/video") and kw.get("method", "GET") == "GET":
            barrier.wait()  # only passes if all three are in flight together
        return real(self, path, *a, **kw)

    monkeypatch.setattr(Client, "request", spy)
    assert len(fireshare_lib.fetch(ids, copy="source")) == 3


def test_second_fetch_of_unchanged_clip_does_not_redownload(credentials, upload, downloads):
    vid = upload("same")
    first = fireshare_lib.fetch([vid], copy="source")
    assert len(downloads) == 1
    second = fireshare_lib.fetch([vid], copy="source")
    assert len(downloads) == 1
    assert [r["path"] for r in second] == [r["path"] for r in first]


def test_fetch_redownloads_after_server_file_changes(credentials, upload, app, downloads):
    vid = upload("changing")
    path = fireshare_lib.fetch([vid], copy="source")[0]["path"]
    old_size = len(open(path, "rb").read())
    time.sleep(0.05)
    with open(source_file(app, vid), "ab") as f:
        f.write(b"\0" * 100)
    fireshare_lib.fetch([vid], copy="source")
    assert len(downloads) == 2
    assert len(open(path, "rb").read()) == old_size + 100


def test_preview_and_source_cache_separately(credentials, upload, isolated_home):
    vid = upload("both")
    fireshare_lib.fetch([vid], copy="preview")
    fireshare_lib.fetch([vid], copy="source")
    assert sorted(p.name for p in cache_dir(isolated_home).glob("*.mp4")) == \
        [f"{vid}-preview.mp4", f"{vid}-source.mp4"]


def test_trim_offset_is_the_one_of_the_downloaded_file(credentials, upload, app):
    """A trimmed Clip with a 1080p copy: preview gets start_time, source gets 0."""
    from fireshare import db
    from fireshare.models import VideoInfo
    vid = upload("trimmed")
    with app.app_context():
        info = VideoInfo.query.filter_by(video_id=vid).one()
        info.start_time, info.has_crop = 2.5, True
        db.session.commit()
    derived = app.config["PATHS"]["processed"] / "derived" / vid
    derived.mkdir(parents=True, exist_ok=True)
    (derived / f"{vid}-1080p.mp4").write_bytes(source_file(app, vid).read_bytes())
    assert fireshare_lib.fetch([vid], copy="preview")[0]["trim_offset"] == 2.5
    assert fireshare_lib.fetch([vid], copy="preview")[0]["trim_offset"] == 2.5  # cached path
    assert fireshare_lib.fetch([vid], copy="source")[0]["trim_offset"] == 0


def test_cache_prune_empties_the_video_cache(credentials, upload, isolated_home, capsys):
    vid = upload("pruned")
    fireshare_lib.fetch([vid], copy="source")
    assert list(cache_dir(isolated_home).iterdir())
    assert cli.main(["cache", "prune"]) == 0
    assert not list(cache_dir(isolated_home).iterdir())
    assert json.loads(capsys.readouterr().out)["removed"] >= 1
    assert fireshare_lib.cache_prune()["removed"] == 0  # missing/empty cache is fine


def test_fetch_unknown_clip_fails_cleanly(credentials, capsys):
    assert cli.main(["fetch", "nope"]) == 1
    assert "not found" in capsys.readouterr().err.lower()
