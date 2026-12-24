"""Session-authenticated Review endpoints (used by the timeline editors).

PUT    /api/clips/<video_id>/reviewed   Mark reviewed -> 200 Clip Context `review` section
       ({state, by, at, automatic, saved_by, saved_at}). Allowed on a Clip with no Review
       state; releases gemini.
DELETE /api/clips/<video_id>/reviewed   Unmark: back to awaiting review -> 200 `review` section.
PUT    /api/clips/<video_id>/skipped    Skip review (admin, session only): state skipped -> 200 section.
GET    /api/clips/awaiting-review       The review page's list (any signed-in user): [{video_id, title, game,
       duration, uploader, own, held_at, saved_by, saved_at, reviewing}] of the Clips awaiting
       review that the user may review. `own`: the caller uploaded it. `reviewing`: who else is
       reviewing the Clip now. Session or API token.
Mark/Unmark need the review right (`User.can_review`): 401 anonymous, 403 otherwise,
404 for an unknown Clip.

GET    /api/clips/<video_id>/review-video   The video to review the Clip with (`video.review_file`
       chooses the file), for those with the review right: ETag, ranges, If-Range. 404 {error}
       when there is no file. API token only: in the browser the uncut original takes edit rights.

PUT    /api/clips/<video_id>/reviewing  The caller has the Clip open; repeat every 30 s, a report counts for 2 minutes
       -> 200 {reported, reviewing: [{username, display_name, name, avatar_url}]}, the others reviewing it now.
       With body {only_if_free: true} nothing is stored (reported false) when someone else is reviewing it.
DELETE /api/clips/<video_id>/reviewing  The caller left the Clip -> 204, also without a report.
Both need the review right; session or API token.

POST   /api/clips/review-states   body {video_ids: [id, ...]} (1-500 strings, may be empty)
       -> 200 {token_queue: true, clips: [{video_id, scribe_status, review_state, has_correction}]}
       (`token_queue`: this server lets an API token read the queue) with `clips` in request
       order, only for Clips the caller may review; unknown and other ids (and repeats)
       are left out. scribe_status: the scribe step's pending|running|done|failed, or null
       without one. review_state: awaiting_review|reviewed|skipped, or null. 400 {error}
       on a malformed body. Session or API token (`accepts_api_token`).
"""
import mimetypes

from flask import Blueprint, jsonify, request, send_file
from flask_login import current_user, login_required

from .. import db
from ..api.decorators import find_clip, reviewable_clip, strict_admin_required
from ..api.upload_tokens import accepts_api_token, api_token_only
from ..corrections import Correction
from ..enrichment.models import EnrichmentStep
from ..models import Video
from . import Review, reviewing, service
from .video import review_file

review_api = Blueprint('review_api', __name__, url_prefix='/api/clips')

MAX_BATCH = 500


@review_api.route('/awaiting-review')
@accepts_api_token
@login_required
def awaiting_review():
    return jsonify(service.queue(current_user))


@review_api.route('/<video_id>/reviewed', methods=['PUT'])
@accepts_api_token
@login_required
def mark_reviewed(video_id):
    video, error = reviewable_clip(video_id)
    if error:
        return error
    service.mark_reviewed(video.video_id, current_user)
    return jsonify(service.section(video))


@review_api.route('/<video_id>/reviewed', methods=['DELETE'])
@accepts_api_token
@login_required
def unmark_reviewed(video_id):
    video, error = reviewable_clip(video_id)
    if error:
        return error
    service.unmark_reviewed(video.video_id, current_user)
    return jsonify(service.section(video))


@review_api.route('/<video_id>/reviewing', methods=['PUT'])
@accepts_api_token
@login_required
def report_reviewing(video_id):
    video, error = reviewable_clip(video_id)
    if error:
        return error
    data = request.get_json(silent=True)
    only_if_free = isinstance(data, dict) and data.get('only_if_free') is True
    reported, others = reviewing.report(video.video_id, current_user, only_if_free)
    return jsonify(reported=reported, reviewing=others)


@review_api.route('/<video_id>/reviewing', methods=['DELETE'])
@accepts_api_token
@login_required
def leave_reviewing(video_id):
    video, error = reviewable_clip(video_id)
    if error:
        return error
    reviewing.leave(video.video_id, current_user)
    return '', 204


@review_api.route('/<video_id>/review-video')
@api_token_only
def review_video(video_id):
    video = find_clip(video_id)  # the decorator answered 404 and 403
    path = review_file(video)
    if path is None:
        return jsonify(error='There is no video file for this clip.'), 404
    # nginx passes /api/ through, Range and If-Range included, so Flask answers them.
    response = send_file(path, mimetype=mimetypes.guess_type(path.name)[0] or 'video/mp4', conditional=True)
    response.headers['Accept-Ranges'] = 'bytes'  # also on a whole answer, so a client knows it can resume
    return response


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
    reviewable = [i for i in ids if i in videos and current_user.can_review(videos[i])]
    scribe = dict(db.session.query(EnrichmentStep.video_id, EnrichmentStep.status)
                  .filter(EnrichmentStep.step == 'scribe', EnrichmentStep.video_id.in_(reviewable)))
    states = dict(db.session.query(Review.video_id, Review.state).filter(Review.video_id.in_(reviewable)))
    corrected = {v for (v,) in db.session.query(Correction.video_id).filter(Correction.video_id.in_(reviewable))}
    return jsonify(token_queue=True,
                   clips=[{'video_id': i, 'scribe_status': scribe.get(i), 'review_state': states.get(i),
                           'has_correction': i in corrected} for i in reviewable])


@review_api.route('/<video_id>/skipped', methods=['PUT'])
@strict_admin_required
def skip_review(video_id):
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return jsonify(error='Clip not found.'), 404
    service.skip(video.video_id, current_user)
    return jsonify(service.section(video))
