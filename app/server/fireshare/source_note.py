"""Source Note: why SteamReplay picked a Clip, supplied at upload time.

Fork-only module. One row per Clip in `source_note`, keyed by Clip. Also holds the
parsing of the upload's `recordedAt` (offset-aware ISO-8601 -> UTC naive, the
convention for stored times).
"""
import json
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
    """ISO-8601 string with an offset -> naive UTC datetime; None for empty.
    ValueError if invalid or if the value carries no offset (the time would be ambiguous)."""
    value = (value or '').strip()
    if not value:
        return None
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        raise ValueError('recordedAt needs a UTC offset, e.g. 2026-03-04T10:30:00+01:00 or ...Z')
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _clean(value):
    value = (value or '').strip()
    return value or None


def save_source_note(video_id, note):
    """Write the Source Note (dict with kind/reason/quote) for a Clip, replacing any existing
    one. A note with no non-empty field is not stored and leaves an existing note alone."""
    values = {key: _clean((note or {}).get(key)) for key in FIELDS}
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
        # stored naive UTC, so spell the offset out
        args.append(f"--recorded-at={recorded_at.isoformat()}+00:00")
    values = {key: _clean((note or {}).get(key)) for key in FIELDS}
    if any(values.values()):
        args.append(f"--source-note={json.dumps(values)}")
    return args


def parse_note_option(value):
    """The `--source-note` JSON option -> dict (empty when not given); ValueError if malformed."""
    if not value:
        return {}
    note = json.loads(value)
    if not isinstance(note, dict):
        raise ValueError('source note must be a JSON object')
    return note


def forget(video_id):
    """Stage the deletion of a Clip's Source Note; the caller commits."""
    SourceNote.query.filter_by(video_id=video_id).delete()
