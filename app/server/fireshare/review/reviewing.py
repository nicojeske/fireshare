"""Who is reviewing a Clip right now (fork-only).

A client reports the Clip it has open (`report`, renewed every 30 seconds) and withdraws that
on leaving (`leave`). At most one row per Clip and account; it counts for `COUNTS_FOR`, so a
crashed client disappears by itself. It is information, not a lock: nothing is refused because
of it, and the Review state does not change. It lives in the database because several server
processes answer requests.
"""
from datetime import timedelta

from .. import db
from ..clock import utcnow
from ..models import User

COUNTS_FOR = timedelta(minutes=2)


class Reviewing(db.Model):
    __tablename__ = 'reviewing'

    video_id = db.Column(db.String(32), primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey('user.id', ondelete='CASCADE'), primary_key=True)
    at = db.Column(db.DateTime, nullable=False)  # the last report

    # SQLite does not enforce the foreign key here, so the ORM removes an account's rows with it.
    user = db.relationship(User, backref=db.backref('reviewing', cascade='all, delete-orphan'))


def others(video_ids, user):
    """{video_id: [mention_json, ...]} of the accounts other than `user` reviewing these Clips
    now, by username; Clips nobody else has open are left out."""
    out = {}
    rows = (db.session.query(Reviewing.video_id, User).join(User, User.id == Reviewing.user_id)
            .filter(Reviewing.video_id.in_(video_ids), Reviewing.user_id != user.id,
                    Reviewing.at > utcnow() - COUNTS_FOR)
            .order_by(User.username))
    for video_id, other in rows:
        out.setdefault(video_id, []).append(other.mention_json())
    return out


def report(video_id, user, only_if_free=False):
    """`user` has the Clip open (also: still). -> (reported, others). With `only_if_free`
    nothing is stored when someone else is reviewing it. Commits."""
    # Clearing old rows first also takes SQLite's write lock, so of two people reporting an
    # untaken Clip at the same moment the second one sees the first.
    Reviewing.query.filter(Reviewing.at <= utcnow() - COUNTS_FOR).delete()
    there = others([video_id], user).get(video_id, [])
    reported = not (only_if_free and there)
    if reported:
        db.session.merge(Reviewing(video_id=video_id, user_id=user.id, at=utcnow()))
    db.session.commit()
    return reported, there


def leave(video_id, user):
    """Withdraw `user`'s report, if any. Commits."""
    Reviewing.query.filter_by(video_id=video_id, user_id=user.id).delete()
    db.session.commit()


def delete_for_video(video_id):
    """Stage the delete of a Clip's reports; the caller commits."""
    Reviewing.query.filter_by(video_id=video_id).delete()
