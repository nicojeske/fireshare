"""Speakers and Voice Profiles (fork-only).

`speaker`: one row per Clip and Scribe label, never shared across Clips; holds the
embedding (written by the `embed` step), the word spans it was computed from (used to
carry a confirmation over a Scribe re-run) and the confirmed Person (nullable).
`voice_sample`: one embedding for a Person. A `confirmed` sample is taken from a Speaker
at Mark reviewed (`service.learn`) and is deleted whenever that Clip's Speakers are rebuilt,
reverted or re-reviewed (replaced); a `seed` sample is hand-labelled (`seed.py` ties it to
the Speaker it was matched on, `source_speaker_id`) and survives all of that: when its
Speaker is rebuilt away it keeps the Person and loses the source. Only deleting the Clip
removes a Clip's seed samples. A Person's Voice Profile is the centroid of their
samples, computed on the fly (see `service`). SQLite FKs are not enforced here, so the ORM relationships
(and `service.delete_for_video`) do the cascading.
"""
from datetime import datetime

from sqlalchemy.orm import backref

from .. import db
from ..persons import Person

SEED, CONFIRMED = 'seed', 'confirmed'


class Speaker(db.Model):
    __tablename__ = 'speaker'
    __table_args__ = (db.UniqueConstraint('video_id', 'label', name='uq_speaker_video_label'),)

    id = db.Column(db.Integer, primary_key=True)
    video_id = db.Column(db.String(32), nullable=False, index=True)
    label = db.Column(db.String(64), nullable=False)
    embedding = db.Column(db.JSON, nullable=True)
    spans = db.Column(db.JSON, nullable=False, default=list)
    person_id = db.Column(db.Integer, db.ForeignKey('person.id', ondelete='SET NULL'), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    person = db.relationship(Person, backref=backref('speakers'))


class VoiceSample(db.Model):
    __tablename__ = 'voice_sample'

    id = db.Column(db.Integer, primary_key=True)
    person_id = db.Column(db.Integer, db.ForeignKey('person.id', ondelete='CASCADE'),
                          nullable=False, index=True)
    embedding = db.Column(db.JSON, nullable=False)
    source_speaker_id = db.Column(db.Integer, db.ForeignKey('speaker.id', ondelete='SET NULL'),
                                  nullable=True, index=True)
    origin = db.Column(db.String(16), nullable=False)  # SEED | CONFIRMED
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    person = db.relationship(Person, backref=backref('voice_samples', cascade='all, delete-orphan'))
