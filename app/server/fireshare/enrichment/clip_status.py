"""Session-authenticated Enrichment status of one Clip (for the clip page).

GET /api/clips/<video_id>/enrichment -> {status, can_edit}
status: not_enriched (no step rows) | in_progress | done | failed.
failed wins over in_progress; done means every step row is done.

POST /api/clips/<video_id>/scribe/force-rerun -> 200 {count}: the forced Scribe re-run.
Deletes the Clip's Correction, sets awaiting review (gemini held again) and re-runs scribe
and its dependents. Needs edit rights on the Clip: 401 anonymous (a library API token is not
a session), 403 otherwise, 404 unknown Clip, 400 for a Highlight Compilation.
"""
from flask import Blueprint, jsonify
from flask_login import current_user, login_required

from ..models import Video
from . import admin
from .models import DONE, FAILED, EnrichmentStep

clip_enrichment = Blueprint('clip_enrichment', __name__, url_prefix='/api/clips')


def clip_status(video_id):
    statuses = {r.status for r in EnrichmentStep.query.filter_by(video_id=video_id)}
    if not statuses:
        return 'not_enriched'
    if FAILED in statuses:
        return 'failed'
    return 'done' if statuses == {DONE} else 'in_progress'


@clip_enrichment.route('/<video_id>/enrichment', methods=['GET'])
@login_required
def get_clip_enrichment(video_id):
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return jsonify(error='Clip not found.'), 404
    return jsonify(status=clip_status(video_id), can_edit=bool(current_user.can_modify(video, 'edit')))


@clip_enrichment.route('/<video_id>/scribe/force-rerun', methods=['POST'])
@login_required
def force_rerun_scribe(video_id):
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return jsonify(error='Clip not found.'), 404
    if not current_user.can_modify(video, 'edit'):
        return jsonify(error='You can only edit your own uploads.'), 403
    try:
        return jsonify(count=admin.force_rerun_scribe(video_id, current_user))
    except admin.EnrichmentError as e:
        return jsonify(error=str(e)), 400
