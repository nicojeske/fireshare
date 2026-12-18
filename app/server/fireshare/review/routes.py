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

POST   /api/clips/review-states   body {video_ids: [id, ...]} (1-500 strings, may be empty)
       -> 200 {clips: [{video_id, scribe_status, review_state, has_correction}]} in request
       order, only for Clips the caller may edit; unknown and non-editable ids (and repeats)
       are left out. scribe_status: the scribe step's pending|running|done|failed, or null
       without one. review_state: awaiting_review|reviewed|skipped, or null. 400 {error}
       on a malformed body. Session or API token (`accepts_api_token`).
"""
from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required

from .. import db
from ..api.decorators import strict_admin_required
from ..api.upload_tokens import accepts_api_token
from ..corrections import Correction
from ..enrichment.models import EnrichmentStep
from ..models import Video
from . import Review, service

review_api = Blueprint('review_api', __name__, url_prefix='/api/clips')

MAX_BATCH = 500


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
@accepts_api_token
@login_required
def mark_reviewed(video_id):
    video, error = _editable(video_id)
    if error:
        return error
    service.mark_reviewed(video.video_id, current_user)
    return jsonify(service.section(video))


@review_api.route('/<video_id>/reviewed', methods=['DELETE'])
@accepts_api_token
@login_required
def unmark_reviewed(video_id):
    video, error = _editable(video_id)
    if error:
        return error
    service.unmark_reviewed(video.video_id, current_user)
    return jsonify(service.section(video))


@review_api.route('/review-states', methods=['POST'])
@accepts_api_token
@login_required
def review_states():
    data = request.get_json(silent=True)
    ids = data.get('video_ids') if isinstance(data, dict) else None
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids) or len(ids) > MAX_BATCH:
        return jsonify(error=f'video_ids must be a list of at most {MAX_BATCH} clip ids.'), 400
    ids = list(dict.fromkeys(ids))
    videos = {v.video_id: v for v in Video.query.filter(Video.video_id.in_(ids))}
    editable = [i for i in ids if i in videos and current_user.can_modify(videos[i], 'edit')]
    scribe = dict(db.session.query(EnrichmentStep.video_id, EnrichmentStep.status)
                  .filter(EnrichmentStep.step == 'scribe', EnrichmentStep.video_id.in_(editable)))
    states = dict(db.session.query(Review.video_id, Review.state).filter(Review.video_id.in_(editable)))
    corrected = {v for (v,) in db.session.query(Correction.video_id).filter(Correction.video_id.in_(editable))}
    return jsonify(clips=[{'video_id': i, 'scribe_status': scribe.get(i), 'review_state': states.get(i),
                           'has_correction': i in corrected} for i in editable])


@review_api.route('/<video_id>/skipped', methods=['PUT'])
@strict_admin_required
def skip_review(video_id):
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return jsonify(error='Clip not found.'), 404
    service.skip(video.video_id, current_user)
    return jsonify(service.section(video))
