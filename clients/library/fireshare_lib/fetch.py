"""`fetch` and `cache prune`: Clip video files cached under ~/.cache/fireshare-lib/videos.

A cached file `<id>-<copy>.mp4` has a sidecar `<id>-<copy>.json` (etag, size). Each fetch
asks the server with HEAD first; the file is re-downloaded only when ETag or size differ.
The trim offset always comes from the response for the file actually on disk: the GET that
downloaded it, or the HEAD that confirmed the cached copy is still current.
"""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .config import load_settings
from .errors import FireshareLibError
from .http import Client

OFFSET_HEADER = "X-Fireshare-Trim-Offset"
COPIES = ("preview", "source")
MAX_PARALLEL = 4


def cache_root() -> Path:
    return Path.home() / ".cache" / "fireshare-lib" / "videos"


def _offset(resp):
    raw = resp.headers.get(OFFSET_HEADER, "0")
    try:
        value = float(raw)
    except ValueError:
        raise FireshareLibError(f"Server sent a bad {OFFSET_HEADER}: {raw!r}")
    return int(value) if value.is_integer() else value


def _fetch_one(client: Client, video_id: str, copy: str) -> dict:
    root = cache_root()
    root.mkdir(parents=True, exist_ok=True)
    path = root / f"{video_id}-{copy}.mp4"
    meta_path = root / f"{video_id}-{copy}.json"
    api = f"/clips/{video_id}/video"
    params = {"copy": copy}

    head = client.request(api, params=params, method="HEAD")
    etag, size = head.headers.get("ETag"), head.headers.get("Content-Length")
    if path.exists() and meta_path.exists() and etag and size:
        try:
            meta = json.loads(meta_path.read_text())
        except ValueError:
            meta = {}
        if meta.get("etag") == etag and meta.get("size") == int(size) \
                and path.stat().st_size == int(size):
            return {"id": video_id, "copy": copy, "path": str(path),
                    "trim_offset": _offset(head), "downloaded": False}

    tmp = root / f".{video_id}-{copy}.{os.getpid()}.part"
    resp = client.request(api, params=params, stream=True)
    try:
        with open(tmp, "wb") as f:
            for chunk in resp.iter_content(1 << 20):
                f.write(chunk)
    finally:
        resp.close()
    # Validators and offset come from the GET itself: the file may have changed since the HEAD.
    meta = {"etag": resp.headers.get("ETag"), "size": tmp.stat().st_size}
    os.replace(tmp, path)
    meta_path.write_text(json.dumps(meta))
    return {"id": video_id, "copy": copy, "path": str(path),
            "trim_offset": _offset(resp), "downloaded": True}


def fetch(ids, copy: str = "preview", client: Client | None = None) -> list:
    """Download Clips in parallel into the cache; returns `[{id, copy, path, trim_offset, downloaded}]`.

    `trim_offset` is the source second at which the file's time 0 sits (map source time t to
    file time `t - trim_offset`). Results keep the order of `ids`.
    """
    if copy not in COPIES:
        raise FireshareLibError(f'copy must be one of {", ".join(COPIES)}')
    ids = list(dict.fromkeys(ids))
    if not ids:
        return []
    client = client or Client(load_settings())
    with ThreadPoolExecutor(max_workers=min(MAX_PARALLEL, len(ids))) as pool:
        return list(pool.map(lambda i: _fetch_one(client, i, copy), ids))


def cache_prune() -> dict:
    """Delete every cached video; returns `{removed, path}` (removed counts videos)."""
    root = cache_root()
    removed = 0
    if root.is_dir():
        for p in root.iterdir():
            if p.is_file():
                if p.suffix == ".mp4":
                    removed += 1
                p.unlink()
    return {"removed": removed, "path": str(root)}
