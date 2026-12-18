"""Review (fork-only): whether a person has checked a Clip's Transcript.

At most one `review` row per Clip. `state` is `awaiting_review`, `reviewed` or `skipped`;
`by` is the account that set it (None when `automatic`), `at` when. A row whose `state` is
None marks a new Clip that will be held for review once its `scribe` step is done: it has
no Review state yet (and keeps none while scribe has failed). Clips that existed before
the gate have no row at all, so they are never held.
"""
from .. import db
from ..models import User

AWAITING, REVIEWED, SKIPPED = 'awaiting_review', 'reviewed', 'skipped'
HELD = None  # the marker's state: no Review state yet (see `Review.held`)


class Review(db.Model):
    __tablename__ = 'review'

    video_id = db.Column(db.String(32), primary_key=True)
    state = db.Column(db.String(16), nullable=True, index=True)
    by_id = db.Column(db.Integer, db.ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    at = db.Column(db.DateTime, nullable=True)
    automatic = db.Column(db.Boolean, nullable=False, default=False)

    by = db.relationship(User)

    @property
    def held(self):
        """The marker of a new Clip whose scribe step is not done: not a Review state, served
        as none, but the runner's gate already knows the Clip is new."""
        return self.state is HELD
