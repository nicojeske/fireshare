"""Corrections (fork-only): a person's edited copy of a Clip's Transcript.

At most one `correction` row per Clip. Its `id` is a fresh random hex string each time a
Correction is started, so one that was deleted and started again is a different
Correction (an integer key could be reused by SQLite). `words` is the full word list in
the shape of the scribe step's output (`text`, `start`, `end`, `speaker`, and `unsure` or
`logprob` only on words nobody touched); `persons` maps each Speaker label to a person id or None.
`revision` starts at 1 and goes up with every save and every naming written into the row, so
a save can say which state it is based on.
The transcribed original in the `scribe` step stays unchanged next to it (see `service`).
"""
import uuid

from .. import db
from ..clock import utcnow
from ..models import User


def new_id():
    return uuid.uuid4().hex


class Correction(db.Model):
    __tablename__ = 'correction'

    id = db.Column(db.String(32), primary_key=True, default=new_id)
    video_id = db.Column(db.String(32), nullable=False, unique=True, index=True)
    words = db.Column(db.JSON, nullable=False, default=list)
    persons = db.Column(db.JSON, nullable=False, default=dict)
    revision = db.Column(db.Integer, nullable=False, default=1, server_default='1')
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    saved_by_id = db.Column(db.Integer, db.ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    saved_at = db.Column(db.DateTime, nullable=False, default=utcnow)

    saved_by = db.relationship(User)
