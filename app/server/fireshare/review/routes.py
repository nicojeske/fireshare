"""Session-authenticated Review endpoints (used by the timeline editors).

PUT    /api/clips/<video_id>/reviewed   Mark reviewed -> 200 Clip Context `review` section
       ({state, by, at, automatic, saved_by, saved_at}). Allowed on a Clip with no Review
       state; releases gemini.
DELETE /api/clips/<video_id>/reviewed   Unmark: back to awaiting review -> 200 `review` section.
PUT    /api/clips/<video_id>/skipped    Skip review (admin, session only): state skipped -> 200 section.
GET    /api/clips/awaiting-review       The review page's list (any signed-in user): [{video_id, title, game,
       duration, uploader, held_at, saved_by, saved_at}] of the Clips awaiting review that the user may edit.
Mark/Unmark need edit rights on the Clip (edit_own / edit_any): 401 anonymous, 403 otherwise,
404 for an unknown Clip.
"""
from flask import Blueprint, jsonify
from flask_login import current_user, login_required

from ..api.decorators import strict_admin_required
from ..models import Video
from . import service

review_api = Blueprint('review_api', __name__, url_prefix='/api/clips')


def _editable(video_id):
    """(video, None) when the current user may edit the Clip, else (None, error response)."""
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return None, (jsonify(error='Clip not found.'), 404)
    if not current_user.can_modify(video, 'edit'):
        return None, (jsonify(error='You can only edit your own uploads.'), 403)
    return video, None


@review_api.route('/awaiting-review')
@login_required
def awaiting_review():
    return jsonify(service.queue(current_user))


@review_api.route('/<video_id>/reviewed', methods=['PUT'])
@login_required
def mark_reviewed(video_id):
    video, error = _editable(video_id)
    if error:
        return error
    service.mark_reviewed(video.video_id, current_user)
    return jsonify(service.section(video))


@review_api.route('/<video_id>/reviewed', methods=['DELETE'])
@login_required
def unmark_reviewed(video_id):
    video, error = _editable(video_id)
    if error:
        return error
    service.unmark_reviewed(video.video_id, current_user)
    return jsonify(service.section(video))


@review_api.route('/<video_id>/skipped', methods=['PUT'])
@strict_admin_required
def skip_review(video_id):
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return jsonify(error='Clip not found.'), 404
    service.skip(video.video_id, current_user)
    return jsonify(service.section(video))
