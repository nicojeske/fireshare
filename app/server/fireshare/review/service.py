"""Review state transitions, the gemini gate's question and the Clip Context `review` section.

All functions need an app context. Functions that say "stage" leave the commit to the caller.
"""
from .. import db
from ..clock import iso, utcnow
from . import AWAITING, REVIEWED, SKIPPED, Review, settings


def get(video_id):
    return db.session.get(Review, video_id)


def hold(video_id):
    """Stage: a new Clip will be held for review once its scribe step is done. No marker
    while the admin setting is off."""
    if settings.hold_enabled() and get(video_id) is None:
        db.session.add(Review(video_id=video_id, state=None))


def _set(video_id, state, user=None):
    row = get(video_id)
    if row is None:
        row = Review(video_id=video_id)
        db.session.add(row)
    row.state, row.at = state, utcnow()
    row.by_id, row.automatic = (user.id, False) if user is not None else (None, True)
    return row


def scribe_done(video_id, output):
    """Stage: scribe finished for a held Clip that has no Review state yet. A Transcript
    with words awaits review; an empty one is skipped automatically, releasing gemini. A Clip
    already awaiting review (a forced re-run restarted it) is skipped the same way when the
    new Transcript is empty: there is nothing to review."""
    row = get(video_id)
    if row is None:
        return
    if row.state is None:
        _set(video_id, AWAITING if output.get('words') else SKIPPED)
    elif row.state == AWAITING and not output.get('words'):
        _set(video_id, SKIPPED)


def mark_reviewed(video_id, user):
    """Mark reviewed (any Clip, also one with no Review state). A done gemini step re-runs
    when the Transcript changed since it last read it, and Voice Profiles learn from the
    Clip (`speakers.service.learn_at_review`). Commits."""
    from ..enrichment.steps.gemini import rerun_if_transcript_changed
    from ..speakers.service import learn_at_review
    row = _set(video_id, REVIEWED, user)
    rerun_if_transcript_changed(video_id)
    learn_at_review(video_id)
    db.session.commit()
    return row


def unmark_reviewed(video_id, user):
    """Back to awaiting review. Commits."""
    row = _set(video_id, AWAITING, user)
    db.session.commit()
    return row


def edited(video_id, user):
    """Stage: a save, naming or revert by `user` sends a reviewed or skipped Clip back to
    awaiting review."""
    row = get(video_id)
    if row is not None and row.state in (REVIEWED, SKIPPED):
        _set(video_id, AWAITING, user)


def restart(video_id, user):
    """Stage: a forced Scribe re-run makes the Clip an unreviewed one again: awaiting review,
    whatever it was (also a Clip with no Review state)."""
    _set(video_id, AWAITING, user)


def skip(video_id, user):
    """Skip review (admin): releases gemini on the Transcript as it is. Commits."""
    row = _set(video_id, SKIPPED, user)
    db.session.commit()
    return row


def awaiting_ids():
    """Ids of the Clips gemini is held for: awaiting review, while the setting is on."""
    if not settings.hold_enabled():
        return set()
    return {v for (v,) in db.session.query(Review.video_id).filter_by(state=AWAITING)}


def delete_for_video(video_id):
    """Stage the delete of a Clip's Review row; the caller commits."""
    Review.query.filter_by(video_id=video_id).delete()


def section(video):
    """Clip Context `review`: {state, by, at, automatic, saved_by, saved_at}; `state` None
    for a Clip with no Review state. saved_by/saved_at are the Correction's last save."""
    from ..corrections.service import get as get_correction
    row = get(video.video_id)
    if row is None or row.state is None:
        out = {'state': None, 'by': None, 'at': None, 'automatic': False}
    else:
        out = {'state': row.state, 'by': row.by.mention_json() if row.by else None,
               'at': iso(row.at), 'automatic': row.automatic}
    correction = get_correction(video.video_id)
    out['saved_by'] = correction.saved_by.mention_json() if correction and correction.saved_by else None
    out['saved_at'] = iso(correction.saved_at) if correction else None
    return out


def queue(user):
    """Entries for the review page: Clips awaiting review that `user` may edit, longest
    waiting first. {video_id, title, game, duration, uploader, held_at, saved_by, saved_at}."""
    from sqlalchemy.orm import joinedload
    from ..corrections.service import Correction
    from ..models import Video, VideoGameLink
    rows = (db.session.query(Review).filter_by(state=AWAITING).order_by(Review.at, Review.video_id).all())
    videos = {v.video_id: v for v in Video.query.filter(Video.video_id.in_([r.video_id for r in rows]))
              .options(joinedload(Video.info), joinedload(Video.uploader)).all()}
    corrections = {c.video_id: c for c in Correction.query.filter(Correction.video_id.in_(list(videos)))
                   .options(joinedload(Correction.saved_by)).all()}
    games = {}
    for link in (VideoGameLink.query.filter(VideoGameLink.video_id.in_(list(videos)))
                 .options(joinedload(VideoGameLink.game)).order_by(VideoGameLink.id)):
        games.setdefault(link.video_id, link.game.name if link.game else None)
    out = []
    for row in rows:
        video = videos.get(row.video_id)
        if video is None or not user.can_modify(video, 'edit'):
            continue
        correction = corrections.get(row.video_id)
        out.append({
            'video_id': row.video_id,
            'title': video.info.title if video.info else None,
            'game': games.get(row.video_id),
            'duration': video.info.duration if video.info else None,
            'uploader': video.uploader.mention_json() if video.uploader else None,
            'held_at': iso(row.at),
            'saved_by': correction.saved_by.mention_json() if correction and correction.saved_by else None,
            'saved_at': iso(correction.saved_at) if correction else None,
        })
    return out
