"""Session-authenticated Correction endpoints (used by the timeline editors).

PUT    /api/clips/<video_id>/correction
       body {extends: <correction id> | null, words: [word], persons: {label: person_id | null}}
       A word is {text, start, end, speaker, logprob?}; send `logprob` only on untouched words.
       `extends: null` starts a Correction (201); if one exists already it is overwritten
       (last write wins, 200). `extends: <id>` overwrites that Correction (200), or, when it
       no longer exists (reverted, or replaced by a newer one), is refused with
       409 {error, code: 'correction_reset'} and nothing is stored.
       -> {id, created_at, saved_by, saved_at}. 400 on a malformed body.
DELETE /api/clips/<video_id>/correction   Revert to Scribe: deletes the Correction -> 204.
A save or revert sends a reviewed or skipped Clip back to awaiting review.
Both need edit rights on the Clip (edit_own / edit_any): 403 otherwise, 404 for an unknown Clip.
"""
from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required

from ..api.upload_tokens import accepts_api_token
from ..models import Video
from . import service

corrections_api = Blueprint('corrections_api', __name__, url_prefix='/api/clips')

RESET = 'correction_reset'


def _editable(video_id):
    """(video, None) when the current user may edit the Clip, else (None, error response)."""
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return None, (jsonify(error='Clip not found.'), 404)
    if not current_user.can_modify(video, 'edit'):
        return None, (jsonify(error='You can only edit your own uploads.'), 403)
    return video, None


@corrections_api.route('/<video_id>/correction', methods=['PUT'])
@accepts_api_token
@login_required
def save_correction(video_id):
    video, error = _editable(video_id)
    if error:
        return error
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or 'extends' not in data:
        return jsonify(error='Say which Correction this save extends (null to start one).'), 400
    extends = data['extends']
    if extends is not None and not isinstance(extends, str):
        return jsonify(error='extends must be a Correction id or null.'), 400
    try:
        words = service.parse_words(data.get('words'))
        persons = service.parse_persons(data.get('persons', {}))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    try:
        correction, created = service.save(video.video_id, words, persons, extends, current_user)
    except service.CorrectionReset:
        return jsonify(error='The correction was reset.', code=RESET), 409
    return jsonify(service.meta(correction)), 201 if created else 200


@corrections_api.route('/<video_id>/correction', methods=['DELETE'])
@accepts_api_token
@login_required
def revert_correction(video_id):
    video, error = _editable(video_id)
    if error:
        return error
    service.revert(video.video_id, current_user)
    return '', 204
