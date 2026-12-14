from .. import db
from . import storage
from .models import EnrichmentStep


def delete_for_video(video_id):
    """Remove a Clip's step rows and raw-response files (called when a Clip is deleted)."""
    EnrichmentStep.query.filter_by(video_id=video_id).delete()
    db.session.commit()
    storage.delete_raw(video_id)
