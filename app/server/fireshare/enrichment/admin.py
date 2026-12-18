"""Enrichment admin: staleness, counts and the actions behind the admin routes and CLI.

All functions need an app context. Dependency resolution is generic over the registry:
re-running a step also resets every step that (transitively) lists it as a prerequisite.
"""
import os

from .. import db
from ..review import settings as review_settings
from ..compilation import compilation_ids
from ..corrections import Correction
from ..models import Video
from ..review import service as review
from . import registry, steps  # noqa: F401  (steps registers them)
from .config import REQUIRED_ENV, enabled
from .models import DONE, FAILED, PENDING, RUNNING, EnrichmentStep


class EnrichmentError(Exception):
    pass


def is_stale(row):
    """A done step whose stored provider, model or prompt version differs from its adapter's.
    Group Lore never makes anything stale."""
    if row.status != DONE or row.step not in registry.step_names():
        return False
    a = registry.get(row.step).adapter
    return (row.provider, row.model, row.prompt_version) != (a.provider, a.model, a.prompt_version)


def key_status():
    return {k: bool(os.getenv(k)) for k in REQUIRED_ENV}


def status():
    keys = key_status()
    counts = {n: {DONE: 0, PENDING: 0, RUNNING: 0, FAILED: 0, 'stale': 0} for n in registry.step_names()}
    for r in EnrichmentStep.query.all():
        c = counts.get(r.step)
        if c is None:
            continue
        c[r.status] = c.get(r.status, 0) + 1
        if is_stale(r):
            c['stale'] += 1
    missing = [k for k, v in keys.items() if not v]
    return {'enabled': enabled(), 'keys': keys,
            'hold_gemini_until_reviewed': review_settings.hold_enabled(),
            'reason': f"{', '.join(missing)} not set" if missing else None,
            'steps': [{'step': n, 'prerequisites': list(registry.get(n).prerequisites), **counts[n]}
                      for n in registry.step_names()]}


def _check_step(step):
    if step not in registry.step_names():
        raise EnrichmentError(f'Unknown step: {step}')


def dependents_of(step):
    """Steps that depend on `step`, transitively, in registry order."""
    found = {step}
    changed = True
    while changed:
        changed = False
        for n in registry.step_names():
            if n not in found and found & set(registry.get(n).prerequisites):
                found.add(n)
                changed = True
    return [n for n in registry.step_names() if n in found and n != step]


def _reset(row):
    row.status, row.attempts, row.last_error = PENDING, 0, None
    row.not_before = row.started_at = row.finished_at = None


def _corrected_ids():
    """Ids of the Clips that have a Correction: normal scribe runs leave them alone."""
    return {v for (v,) in db.session.query(Correction.video_id)}


def backfill():
    """Create the missing step rows for every Clip except Highlight Compilations (a corrected
    Clip gets no new scribe row). Returns how many rows were created."""
    if not enabled():
        raise EnrichmentError('Enrichment is off: set ' + ', '.join(
            k for k, v in key_status().items() if not v))
    have = {(r.video_id, r.step) for r in db.session.query(EnrichmentStep.video_id, EnrichmentStep.step)}
    compilations = compilation_ids()
    corrected = _corrected_ids()
    created = 0
    for (video_id,) in db.session.query(Video.video_id):
        if video_id in compilations:
            continue
        for name in registry.step_names():
            if name == 'scribe' and video_id in corrected:
                continue
            if (video_id, name) not in have:
                db.session.add(EnrichmentStep(video_id=video_id, step=name))
                created += 1
    db.session.commit()
    return created


def retry_failed(step):
    """Reset the failed rows of one step. Returns how many."""
    _check_step(step)
    rows = EnrichmentStep.query.filter_by(step=step, status=FAILED).all()
    if step == 'scribe':
        corrected = _corrected_ids()
        rows = [r for r in rows if r.video_id not in corrected]
    for r in rows:
        _reset(r)
    db.session.commit()
    return len(rows)


def rerun(step, video_ids=None, force=False):
    """Reset `step` plus its dependents. video_ids None = every Clip where `step` is stale,
    else exactly those Clips. Running rows are left alone. Previous output stays until the
    new one overwrites it. Clips with a Correction are skipped for scribe unless `force`
    (only `force_rerun_scribe` passes it). Returns how many rows were reset."""
    _check_step(step)
    if video_ids is None:
        ids = [r.video_id for r in EnrichmentStep.query.filter_by(step=step, status=DONE) if is_stale(r)]
    else:
        ids = list(dict.fromkeys(video_ids))
        known = {v for (v,) in db.session.query(Video.video_id).filter(Video.video_id.in_(ids))}
        unknown = [i for i in ids if i not in known]
        if unknown:
            raise EnrichmentError(f"Unknown clip: {', '.join(unknown)}")
        compilations = compilation_ids() & known
        if compilations:
            raise EnrichmentError(f"Highlight Compilations are not enriched: {', '.join(sorted(compilations))}")
    if step == 'scribe' and not force:
        corrected = _corrected_ids()
        ids = [i for i in ids if i not in corrected]
    n = 0
    for name in [step] + dependents_of(step):
        existing = ({r.video_id: r for r in EnrichmentStep.query.filter_by(step=name)
                     .filter(EnrichmentStep.video_id.in_(ids))} if ids else {})
        for vid in ids:
            row = existing.get(vid)
            if row is None:
                db.session.add(EnrichmentStep(video_id=vid, step=name))
                n += 1
            elif row.status != RUNNING:
                _reset(row)
                n += 1
    db.session.commit()
    return n


def force_rerun_scribe(video_id, user):
    """The forced re-run for one Clip: deletes its Correction and voice samples, sends it
    back to awaiting review (gemini is held again, as for a new Clip), resets scribe with
    its dependents and commits. The new output is an unreviewed Transcript. Raises EnrichmentError for an
    unknown Clip or a Highlight Compilation."""
    from ..corrections.service import delete_for_video as delete_correction
    from ..speakers.service import delete_samples_for_video
    if db.session.query(Video.video_id).filter_by(video_id=video_id).first() is None:
        raise EnrichmentError(f'Unknown clip: {video_id}')
    if video_id in compilation_ids():
        raise EnrichmentError(f'Highlight Compilations are not enriched: {video_id}')
    delete_correction(video_id)
    delete_samples_for_video(video_id)
    review.restart(video_id, user)
    return rerun('scribe', [video_id], force=True)


def renormalise_scribe():
    """Rebuild every done scribe output from its stored raw reply, so old Transcripts gain
    fields `normalise` learned later (word confidence). No provider call; Speakers keep
    their labels, and a Correction is never touched (only Scribe's original is rewritten). Clips without a usable raw reply are left alone. Returns how many changed."""
    import json
    from . import storage
    from .steps.scribe import normalise
    n = 0
    for row in EnrichmentStep.query.filter_by(step='scribe', status=DONE):
        path = storage.raw_path(row.video_id, 'scribe')
        try:
            out = normalise(json.loads(path.read_text())['raw'])
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if out != row.output:
            row.output = out
            n += 1
    db.session.commit()
    return n
