"""The admin setting "Hold gemini until a clip is reviewed", kept in config.json under
`enrichment.hold_gemini_until_reviewed`. On unless the file says otherwise.

Only its own route (`set_hold`) changes it: the general config save keeps the stored value
(`keep_stored`), so a stale settings page cannot bring back an old one.
"""
import json
import os
import stat
import tempfile

from flask import current_app

KEY = 'hold_gemini_until_reviewed'

_cache = {}  # config path -> ((inode, mtime_ns, size), parsed config or None when unreadable)


def _path():
    return current_app.config['PATHS']['data'] / 'config.json'


def _config():
    """The parsed config.json ({} when missing or broken). `claim_next` asks on every poll, so
    the file is only re-read when its inode, mtime or size changed."""
    path = _path()
    try:
        st = os.stat(path)
    except OSError:
        return {}
    stamp = (st.st_ino, st.st_mtime_ns, st.st_size)
    hit = _cache.get(path)
    if hit is not None and hit[0] == stamp:
        return hit[1]
    try:
        with open(path) as f:
            config = json.load(f)
    except (OSError, ValueError):
        config = {}
    if not isinstance(config, dict):
        config = {}
    _cache[path] = (stamp, config)
    return config


def _section(config):
    section = config.get('enrichment')
    return section if isinstance(section, dict) else {}


def hold_enabled():
    return _section(_config()).get(KEY, True) is not False


def keep_stored(config):
    """Make `config` (a settings page's whole config, about to be written) carry the stored
    value of this setting, or none when none is stored."""
    stored = _section(_config())
    if KEY in stored:
        if not isinstance(config.get('enrichment'), dict):
            config['enrichment'] = {}
        config['enrichment'][KEY] = stored[KEY]
    elif isinstance(config.get('enrichment'), dict):
        config['enrichment'].pop(KEY, None)


def set_hold(value):
    path = _path()
    with open(path) as f:
        config = json.load(f)
    config.setdefault('enrichment', {})[KEY] = bool(value)
    mode = stat.S_IMODE(os.stat(path).st_mode)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix='.tmp')  # created 0600
    try:
        with os.fdopen(fd, 'w') as f:
            f.write(json.dumps(config, indent=2))
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
