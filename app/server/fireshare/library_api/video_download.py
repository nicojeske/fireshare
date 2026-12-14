"""Video download for the library API: `GET /api/library/clips/<id>/video?copy=preview|source`.

Which file is served decides the trim offset header `X-Fireshare-Trim-Offset`: the
source second at which the served file's time 0 sits.
- `source` is the uncut original, which starts at source second 0 -> offset 0.
- `preview` is the 1080p copy. Derived copies are cut from the crop, so with a crop
  its time 0 is source second `start_time` -> offset = start_time (0 if untrimmed).
- `preview` with no 1080p copy falls back to the uncut original -> offset 0.
Passwords are ignored; auth is the library before_request gate.
"""
import mimetypes

from flask import current_app, jsonify, request, send_file

from ..models import Video
from . import library_api

OFFSET_HEADER = 'X-Fireshare-Trim-Offset'


def _fmt(seconds):
    return str(int(seconds)) if float(seconds).is_integer() else repr(float(seconds))


@library_api.route('/clips/<video_id>/video')
def clip_video(video_id):
    copy = request.args.get('copy', 'preview')
    if copy not in ('preview', 'source'):
        return jsonify(error='copy must be "preview" or "source"'), 400
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return jsonify(error='Clip not found'), 404

    processed = current_app.config['PATHS']['processed']
    path = processed / 'video_links' / f'{video_id}{video.extension}'
    offset = 0
    if copy == 'preview':
        p1080 = processed / 'derived' / video_id / f'{video_id}-1080p.mp4'
        if p1080.exists():
            path = p1080
            info = video.info
            if info is not None and info.has_crop and info.start_time:
                offset = info.start_time
    if not path.exists():
        return jsonify(error='Video file missing'), 404

    mimetype = mimetypes.guess_type(path.name)[0] or 'video/mp4'
    resp = send_file(path, mimetype=mimetype, conditional=True)
    resp.headers[OFFSET_HEADER] = _fmt(offset)
    resp.headers['Access-Control-Expose-Headers'] = OFFSET_HEADER
    return resp
