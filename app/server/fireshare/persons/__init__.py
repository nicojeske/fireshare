"""Persons: the people of the group, identified by a person tag and linked to a User.

Fork-only module. A Person's name is its tag's name. Deleting the tag deletes the
Person (ORM cascade); deleting the User keeps the Person and clears its user link
(SQLAlchemy's default for a non-cascaded relationship). SQLite foreign keys are not
enforced in this app, so the ORM relationships do the work, not the DB constraints.
"""
from datetime import datetime

from sqlalchemy.orm import backref

from .. import db
from ..models import CustomTag, User, VideoTagLink


class Person(db.Model):
    __tablename__ = 'person'

    id = db.Column(db.Integer, primary_key=True)
    tag_id = db.Column(db.Integer, db.ForeignKey('custom_tag.id', ondelete='CASCADE'),
                       nullable=False, unique=True)
    user_id = db.Column(db.Integer, db.ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True, unique=True)
    created_at = db.Column(db.DateTime(), default=datetime.utcnow)

    tag = db.relationship(CustomTag, lazy='joined',
                          backref=backref('person', uselist=False, cascade='all, delete-orphan'))
    user = db.relationship(User, lazy='joined', backref=backref('person', uselist=False))

    @property
    def name(self):
        return self.tag.name

    def json(self):
        return {
            'id': self.id,
            'tag_id': self.tag_id,
            'name': self.name,
            'color': self.tag.color,
            'user_id': self.user_id,
            'username': self.user.username if self.user else None,
        }


def person_tag_names():
    """Names of every person tag, sorted. Used as Scribe keyterms."""
    return sorted(p.name for p in Person.query.all())


def recorder_for(video):
    """The Person whose User uploaded the Clip, or None (shared/unlinked/unknown Uploader)."""
    if video.uploaded_by is None:
        return None
    return Person.query.filter_by(user_id=video.uploaded_by).first()


def candidate_persons(video):
    """The Clip's candidate Persons: its person tags plus its Recorder, deduped.

    Order: tagged Persons by name, then the Recorder when not already tagged.
    Used to restrict Speaker suggestions.
    """
    tagged = (Person.query.join(VideoTagLink, VideoTagLink.tag_id == Person.tag_id)
              .filter(VideoTagLink.video_id == video.video_id).all())
    people = sorted(tagged, key=lambda p: p.name)
    recorder = recorder_for(video)
    if recorder is not None and all(p.id != recorder.id for p in people):
        people.append(recorder)
    return people
