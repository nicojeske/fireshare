from .. import db
from ..compilation import is_compilation
from ..review import service as review
from . import registry, steps  # noqa: F401  (steps registers them)
from .cleanup import delete_for_video
from .config import enabled
from .models import EnrichmentStep


def create_steps_for_video(video_id):
    """Fork hook next to the new-clip notification. No-op when Enrichment is off and for
    a Highlight Compilation, so the Source Note must be saved first. The new Clip will be
    held for review before gemini once scribe is done."""
    if not enabled() or is_compilation(video_id):
        return
    have = {s.step for s in EnrichmentStep.query.filter_by(video_id=video_id)}
    for name in registry.step_names():
        if name not in have:
            db.session.add(EnrichmentStep(video_id=video_id, step=name))
    review.hold(video_id)
    db.session.commit()


def drop_steps_for_compilation(video_id):
    """Undo `create_steps_for_video` when a scheduled scan indexed a Highlight Compilation
    before its Source Note was saved. Leaves every other Clip alone."""
    if is_compilation(video_id):
        delete_for_video(video_id)
        db.session.commit()
