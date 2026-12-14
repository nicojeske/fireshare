"""Source Note: why SteamReplay picked a Clip, supplied at upload time.

Fork-only module. One row per Clip in `source_note`, keyed by Clip. Also holds the
parsing of the upload's `recordedAt` (offset-aware ISO-8601 -> UTC naive, the
convention for stored times).
"""
from datetime import datetime, timezone

from . import db

FIELDS = ('kind', 'reason', 'quote')


class SourceNote(db.Model):
    __tablename__ = 'source_note'

    video_id = db.Column(db.String(32), primary_key=True)
    kind = db.Column(db.String(64), nullable=True)
    reason = db.Column(db.Text, nullable=True)
    quote = db.Column(db.Text, nullable=True)


def parse_recorded_at(value):
    """ISO-8601 string -> naive UTC datetime; None for empty; ValueError if invalid.
    A value without an offset is taken as UTC."""
    value = (value or '').strip()
    if not value:
        return None
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _clean(value):
    value = (value or '').strip()
    return value or None


def save_source_note(video_id, kind=None, reason=None, quote=None):
    """Write the Source Note for a Clip; a note with no non-empty field is not stored."""
    values = {'kind': _clean(kind), 'reason': _clean(reason), 'quote': _clean(quote)}
    if not any(values.values()):
        return
    note = db.session.get(SourceNote, video_id)
    if note is None:
        note = SourceNote(video_id=video_id)
        db.session.add(note)
    for key, val in values.items():
        setattr(note, key, val)
    db.session.commit()


def hints_section(video):
    """Clip Context `hints`: the Source Note, or None."""
    note = db.session.get(SourceNote, video.video_id)
    if note is None:
        return None
    return {key: getattr(note, key) for key in FIELDS}


def scan_args(recorded_at=None, note=None):
    """`scan-video` command-line options carrying the upload's extras."""
    args = []
    if recorded_at is not None:
        args.append(f"--recorded-at={recorded_at.isoformat()}")
    for key in FIELDS:
        val = _clean((note or {}).get(key))
        if val:
            args.append(f"--source-{key}={val}")
    return args


def forget(video_id):
    SourceNote.query.filter_by(video_id=video_id).delete()
    db.session.commit()
