"""Session-authenticated Enrichment status of one Clip (for the clip page).

GET /api/clips/<video_id>/enrichment -> {status, can_edit, can_review}
status: not_enriched (no step rows) | in_progress | done | failed.
failed wins over in_progress; done means every step row is done.
can_edit allows the forced Scribe re-run; can_review the transcript editor and Speaker naming.

The forced Scribe re-run lives with the other Clip write routes (`corrections/routes.py`).
"""
from flask import Blueprint, jsonify
from flask_login import current_user, login_required

from ..models import Video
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
    return jsonify(status=clip_status(video_id), can_edit=bool(current_user.can_modify(video, 'edit')),
                   can_review=current_user.can_review(video))
