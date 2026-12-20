"""Fork extension hooks: the only place upstream files call into fork-only code.

- `register(app, init_schedule)`: blueprints, models and the Enrichment worker (create_app).
- `on_clip_deleted(video_id)`: stage the deletion of every fork row and file tied to a Clip
  (`api.helpers.delete_video_files`). It never commits; the caller's own commit covers it.
- `on_clips_reset()`: the same for every Clip at once (admin "reset database").
"""
import os

from . import db, logger


def register(app, init_schedule=False):
    from .group_lore import group_lore_admin
    from .library_api import library_api
    from .library_api.tokens import api_tokens_admin
    from .persons.routes import persons_api
    from .speakers.routes import speakers_api, voices_api
    from .corrections.routes import corrections_api
    from .review.routes import review_api
    from .enrichment.routes import enrichment_admin
    from .enrichment.clip_status import clip_enrichment
    for blueprint in (group_lore_admin, library_api, api_tokens_admin, persons_api, speakers_api, voices_api,
                      corrections_api, review_api, enrichment_admin, clip_enrichment):
        app.register_blueprint(blueprint)

    from . import enrichment
    from .enrichment import models as _enrichment_models  # noqa: F401
    if init_schedule:
        enrichment.log_status()
        if enrichment.enabled() and os.environ.get('FIRESHARE_START_SCHEDULER') == '1':
            from .enrichment.runner import start_worker
            start_worker(app)


def on_clip_deleted(video_id):
    from . import compilation, source_note
    from .enrichment import cleanup
    try:
        cleanup.delete_for_video(video_id)
        source_note.forget(video_id)
        compilation.forget(video_id)
    except Exception as e:
        logger.error(f"Could not clear fork data for video {video_id}: {e}")


def on_clips_reset():
    from .enrichment import storage
    from .models import Video
    for (video_id,) in db.session.query(Video.video_id).all():
        on_clip_deleted(video_id)
    storage.delete_all_raw()
