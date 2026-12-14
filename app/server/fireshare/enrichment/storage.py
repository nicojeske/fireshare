"""Raw provider responses: <data>/enrichment/<video_id>/<step>.json (never exposed)."""
import json
import shutil
from pathlib import Path

from flask import current_app


def _root():
    return Path(current_app.config['PATHS']['data']) / 'enrichment'


def raw_path(video_id, step):
    return _root() / video_id / f'{step}.json'


def save_raw(video_id, step, raw):
    p = raw_path(video_id, step)
    p.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(raw, bytes):
        raw = raw.decode('utf-8', 'replace')
    p.write_text(json.dumps({'raw': raw}))


def delete_raw(video_id):
    shutil.rmtree(_root() / video_id, ignore_errors=True)


def delete_all_raw():
    """Every Clip's raw responses; the downloaded `models` cache stays."""
    root = _root()
    if root.is_dir():
        for child in root.iterdir():
            if child.name != 'models':
                shutil.rmtree(child, ignore_errors=True)
