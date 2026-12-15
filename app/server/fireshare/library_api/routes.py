from datetime import datetime

from flask import jsonify, request

from ..compilation import compilation_ids
from ..group_lore import get_group_lore
from ..models import Video
from . import auth, library_api, versioning
from .context import assemble_clip_context, effective_time


@library_api.before_request
def _gate():
    return versioning.check() or auth.check()


@library_api.route('/token-check')
def token_check():
    """Used by `fireshare-lib login`: reaching here means the credential is valid."""
    return jsonify(server_version=versioning.SERVER_VERSION,
                   min_client_version=versioning.min_client_version())


@library_api.route('/clips/<video_id>/context')
def clip_context(video_id):
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return jsonify(error='Clip not found'), 404
    return jsonify(assemble_clip_context(video))


def _parse_bound(name):
    raw = request.args.get(name)
    if not raw:
        raise ValueError(f'Missing query parameter "{name}"')
    try:
        dt = datetime.fromisoformat(raw.strip().replace(' ', '+'))  # '+' decodes to ' '
    except ValueError:
        raise ValueError(f'"{name}" is not an ISO-8601 timestamp')
    if dt.tzinfo is None:
        raise ValueError(f'"{name}" needs a UTC offset, e.g. 2026-05-01T18:00:00+02:00')
    return dt


@library_api.route('/clips/context')
def clips_context():
    """Clip Contexts for a time range, without Highlight Compilations (they are no drafting material)."""
    try:
        start, end = _parse_bound('from'), _parse_bound('to')
    except ValueError as e:
        return jsonify(error=str(e)), 400
    matched = []
    compilations = compilation_ids()
    for video in Video.query.all():
        if video.video_id in compilations:
            continue
        when, _ = effective_time(video)
        if when is not None and start <= when <= end:
            matched.append((when, video))
    matched.sort(key=lambda pair: (pair[0], pair[1].id))
    return jsonify([assemble_clip_context(v) for _, v in matched])


@library_api.route('/group-lore')
def group_lore():
    return jsonify(get_group_lore())
