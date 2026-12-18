"""The admin setting "Hold gemini until a clip is reviewed", kept in config.json under
`enrichment.hold_gemini_until_reviewed`. On unless the file says otherwise."""
import json
import os
import tempfile

from flask import current_app

KEY = 'hold_gemini_until_reviewed'


def _path():
    return current_app.config['PATHS']['data'] / 'config.json'


def hold_enabled():
    try:
        with open(_path()) as f:
            return json.load(f).get('enrichment', {}).get(KEY, True) is not False
    except (OSError, ValueError, AttributeError):
        return True


def set_hold(value):
    path = _path()
    with open(path) as f:
        config = json.load(f)
    config.setdefault('enrichment', {})[KEY] = bool(value)
    with tempfile.NamedTemporaryFile('w', dir=path.parent, delete=False, suffix='.tmp') as tmp:
        tmp.write(json.dumps(config, indent=2))
    os.replace(tmp.name, path)
