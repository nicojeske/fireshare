"""Enrichment runner. `run_until_idle` is the synchronous entry point used by the
worker loop and the tests; `start_worker` runs it on a polling thread."""
import fcntl
import threading
import time
from datetime import timedelta
from pathlib import Path

import sqlalchemy as sa
from flask import current_app

from .. import db, logger
from ..clock import utcnow
from ..models import Video
from ..review import service as review
from . import registry, steps, storage  # noqa: F401  (steps registers them)
from .models import DONE, FAILED, PENDING, RUNNING, EnrichmentStep
from .providers import StepInput

MAX_ATTEMPTS = 3
BACKOFF_S = (30, 120)  # wait before attempt 2 and 3
POLL_S = 5

_thread_lock = threading.Lock()


def _lock_path():
    return Path(current_app.config['PATHS']['data']) / 'enrichment.lock'


def reset_running():
    """Startup recovery: running rows left by a dead process go back to pending.

    Only done while holding the runner lock, so a live runner in another process (the
    worker gunicorn is recycling) never has its row reset under it."""
    with open(_lock_path(), 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            logger.info('Another enrichment runner is active; leaving running steps alone')
            return
        n = EnrichmentStep.query.filter_by(status=RUNNING).update({'status': PENDING, 'started_at': None})
        db.session.commit()
    if n:
        logger.info(f'Reset {n} running enrichment step(s) to pending on startup')


def _prereqs_done(row):
    need = registry.get(row.step).prerequisites
    if not need:
        return True
    done = {r.step for r in EnrichmentStep.query.filter_by(video_id=row.video_id, status=DONE)}
    return all(n in done for n in need)


def claim(row_id):
    """True if this caller won the pending -> running transition (optimistic update)."""
    res = db.session.execute(
        sa.update(EnrichmentStep)
        .where(sa.and_(EnrichmentStep.id == row_id, EnrichmentStep.status == PENDING))
        .values(status=RUNNING, started_at=utcnow()))
    db.session.commit()
    return res.rowcount == 1


def claim_next():
    """Claim one claimable row (prerequisites done, backoff over, not held for review);
    None if there is none."""
    now = utcnow()
    candidates = (EnrichmentStep.query.filter_by(status=PENDING)
                  .filter(sa.or_(EnrichmentStep.not_before.is_(None), EnrichmentStep.not_before <= now))
                  .order_by(EnrichmentStep.created_at, EnrichmentStep.id).all())
    known = registry.step_names()
    held = review.awaiting_ids()
    for row in candidates:
        if row.step not in known or (row.video_id in held and registry.get(row.step).waits_for_review):
            continue
        if _prereqs_done(row) and claim(row.id):
            return db.session.get(EnrichmentStep, row.id)
    return None


def _media_path(video_id):
    video = Video.query.filter_by(video_id=video_id).first()
    if video is None:
        return None
    return Path(current_app.config['PROCESSED_DIRECTORY']) / 'video_links' / f'{video_id}{video.extension}'


def _execute(row):
    video_id, step = row.video_id, row.step
    spec = registry.get(step)
    adapter = spec.adapter
    try:
        media = _media_path(video_id)
        if media is None:
            raise RuntimeError('clip no longer exists')
        prereqs = {r.step: r.output for r in EnrichmentStep.query.filter_by(video_id=video_id, status=DONE)
                   if r.step in spec.prerequisites}
        raw, output = adapter.run(StepInput(video_id, media, prereqs))
        row = EnrichmentStep.query.filter_by(video_id=video_id, step=step).first()
        if row is None:  # clip deleted while running
            return
        storage.save_raw(video_id, step, raw)
        row.status, row.output, row.last_error = DONE, output, None
        row.provider, row.model, row.prompt_version = adapter.provider, adapter.model, adapter.prompt_version
        row.finished_at = utcnow()
        if spec.after_done:
            spec.after_done(video_id)  # staged with the result
    except Exception as e:
        db.session.rollback()
        logger.warning(f'Enrichment step {step} failed for {video_id}: {e}')
        row = EnrichmentStep.query.filter_by(video_id=video_id, step=step).first()
        if row is None:
            return
        row.attempts += 1
        row.last_error = str(e)
        row.provider = getattr(adapter, 'provider', None)
        row.model = getattr(adapter, 'model', None)
        row.prompt_version = getattr(adapter, 'prompt_version', None)
        if row.attempts >= MAX_ATTEMPTS:
            row.status, row.finished_at = FAILED, utcnow()
        else:
            row.status = PENDING
            row.not_before = utcnow() + timedelta(seconds=BACKOFF_S[row.attempts - 1])
    db.session.commit()


def run_until_idle(ignore_backoff=False):
    """Run claimable steps one at a time until none is left; returns how many ran.

    One step at a time across the server: a file lock in the data dir is held while
    a step runs, and another process holding it makes this return immediately.
    ignore_backoff (tests) skips the retry wait."""
    n = 0
    with _thread_lock, open(_lock_path(), 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        while True:
            if ignore_backoff:
                EnrichmentStep.query.filter(EnrichmentStep.not_before.isnot(None)).update({'not_before': None})
                db.session.commit()
            row = claim_next()
            if row is None:
                return n
            _execute(row)
            n += 1


_worker = None


def start_worker(app):
    """Start the polling worker thread (app factory hook). Idempotent."""
    global _worker
    if _worker is not None and _worker.is_alive():
        return

    def loop():
        with app.app_context():
            try:
                reset_running()
            except Exception as e:
                logger.warning(f'Could not reset enrichment steps: {e}')
            while True:
                try:
                    run_until_idle()
                except Exception as e:
                    logger.error(f'Enrichment worker error: {e}')
                    db.session.rollback()
                time.sleep(POLL_S)

    _worker = threading.Thread(target=loop, daemon=True, name='enrichment-worker')
    _worker.start()
