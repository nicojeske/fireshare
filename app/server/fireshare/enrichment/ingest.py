from .. import db
from . import registry, steps  # noqa: F401  (steps registers them)
from .config import enabled
from .models import EnrichmentStep


def create_steps_for_video(video_id):
    """Fork hook next to the new-clip notification. No-op when Enrichment is off."""
    if not enabled():
        return
    have = {s.step for s in EnrichmentStep.query.filter_by(video_id=video_id)}
    for name in registry.step_names():
        if name not in have:
            db.session.add(EnrichmentStep(video_id=video_id, step=name))
    db.session.commit()
