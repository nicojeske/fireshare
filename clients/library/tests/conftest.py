"""Seam 3: the library client against the real Flask app, running in-process on a local port.

The server's own fixtures (temp DB from the real migrations, ffmpeg clips, in-process scan) are
reused from app/server/tests/conftest.py, so the server dependencies must be installed too.
"""
import importlib.util
import socket
import threading
from datetime import datetime
from pathlib import Path

import pytest
from werkzeug.serving import make_server

_SERVER_CONFTEST = Path(__file__).resolve().parents[3] / "app" / "server" / "tests" / "conftest.py"
_spec = importlib.util.spec_from_file_location("fireshare_server_conftest", _SERVER_CONFTEST)
_server = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_server)

# Re-exported fixtures from the server suite.
app = _server.app
admin_client = _server.admin_client
make_clip = _server.make_clip
in_process_scan = _server.in_process_scan


@pytest.fixture(autouse=True)
def isolated_home(tmp_path, monkeypatch):
    """Config and cache live under HOME; never touch the real one, never inherit credentials."""
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("FIRESHARE_URL", raising=False)
    monkeypatch.delenv("FIRESHARE_TOKEN", raising=False)
    return home


@pytest.fixture
def server_url(app):
    """Base URL of the real app served on a free local port."""
    server = make_server("127.0.0.1", 0, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    thread.join(timeout=5)


@pytest.fixture
def dead_url():
    """A local URL nothing listens on."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    return f"http://127.0.0.1:{port}"


@pytest.fixture
def token(admin_client):
    resp = admin_client.post("/api/admin/api-tokens", json={"name": "client-suite"})
    assert resp.status_code == 201
    return resp.get_json()["token"]["secret"]


@pytest.fixture
def credentials(server_url, token, monkeypatch):
    """FIRESHARE_URL / FIRESHARE_TOKEN pointing at the live app."""
    monkeypatch.setenv("FIRESHARE_URL", server_url)
    monkeypatch.setenv("FIRESHARE_TOKEN", token)
    return server_url, token


@pytest.fixture
def upload(admin_client, make_clip):
    counter = iter(range(1000))

    def _upload(title):
        n = next(counter)
        clip = make_clip(f"{title}.mp4", color=["red", "blue", "green", "yellow", "white"][n % 5],
                         freq=300 + 50 * n)
        with clip.open("rb") as f:
            assert admin_client.post("/api/upload", data={"file": (f, f"{title}.mp4")},
                                     content_type="multipart/form-data").status_code == 201
        videos = admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"]
        return next(v["video_id"] for v in videos if v["info"]["title"] == title)

    return _upload


@pytest.fixture
def set_recorded_at(app):
    """set_recorded_at(video_id, naive_utc_datetime)"""
    def _set(video_id, when: datetime):
        from fireshare import db
        from fireshare.models import Video
        with app.app_context():
            Video.query.filter_by(video_id=video_id).one().recorded_at = when
            db.session.commit()
    return _set
