from .. import db
from . import storage
from .models import EnrichmentStep


def delete_for_video(video_id):
    """Remove a Clip's step rows, Speakers, Correction, Review state, reviewing reports and raw-response files
    (called when a Clip is deleted). Stages the row deletes only; the caller commits."""
    from ..corrections.service import delete_for_video as delete_correction
    from ..review.service import delete_for_video as delete_review
    from ..review.reviewing import delete_for_video as delete_reviewing
    from ..speakers.service import delete_for_video as delete_speakers
    delete_speakers(video_id)
    delete_correction(video_id)
    delete_review(video_id)
    delete_reviewing(video_id)
    EnrichmentStep.query.filter_by(video_id=video_id).delete()
    storage.delete_raw(video_id)
