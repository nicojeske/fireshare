"""Session-authenticated Speaker endpoints (used by the clip page's Speaker control).

GET  /api/clips/<video_id>/speakers            -> {speakers: [view], persons: [{id, name}]}
PUT  /api/clips/<video_id>/speakers/<label>    body {person_id: int | null} -> view
A view is {label, name, person_id, status: confirmed|suggested|anonymous, score}.
Labels are those of the effective Transcript (the Correction's, if the Clip has one).
PUT confirms, changes (a different person_id) or clears (null) the Speaker's Person; it
needs edit rights on the Clip (edit_own / edit_any), like the other clip edits. On a Clip
with a Correction it writes the Person into the Correction as a save (who and when) and
leaves the Speaker rows alone; otherwise it sets the Speaker row's Person.
404 for an unknown Clip, label or Person. Naming sends a reviewed or skipped Clip back to
awaiting review.
"""
from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required

from .. import db
from ..api.upload_tokens import accepts_api_token
from ..corrections import service as corrections
from ..models import Video
from ..persons import Person
from ..review import service as review
from . import Speaker
from .service import set_person, speaker_views

speakers_api = Blueprint('speakers_api', __name__, url_prefix='/api/clips')


def _labels(video_id):
    return list((corrections.effective_transcript(video_id) or {}).get('speakers', []))


def _video(video_id):
    return Video.query.filter_by(video_id=video_id).first()


@speakers_api.route('/<video_id>/speakers', methods=['GET'])
@accepts_api_token
@login_required
def list_speakers(video_id):
    video = _video(video_id)
    if video is None:
        return jsonify(error='Clip not found.'), 404
    persons = sorted(Person.query.all(), key=lambda p: p.name.lower())
    return jsonify(speakers=speaker_views(video, _labels(video_id)),
                   persons=[{'id': p.id, 'name': p.name} for p in persons])


@speakers_api.route('/<video_id>/speakers/<label>', methods=['PUT'])
@accepts_api_token
@login_required
def set_speaker_person(video_id, label):
    video = _video(video_id)
    if video is None:
        return jsonify(error='Clip not found.'), 404
    if not current_user.can_modify(video, 'edit'):
        return jsonify(error='You can only edit your own uploads.'), 403
    data = request.get_json(silent=True) or {}
    person_id = data.get('person_id')
    person = None
    if person_id is not None:
        person = db.session.get(Person, person_id) if isinstance(person_id, int) \
            and not isinstance(person_id, bool) else None
        if person is None:
            return jsonify(error='Person not found.'), 404
    correction = corrections.get(video_id)
    if correction is not None:
        if not corrections.name_speaker(correction, label, person, current_user):
            return jsonify(error='Speaker not found.'), 404
    else:
        row = Speaker.query.filter_by(video_id=video_id, label=label).first()
        if row is None:
            return jsonify(error='Speaker not found.'), 404
        review.edited(video_id, current_user)  # committed by set_person
        set_person(row, person)
    return jsonify(speaker_views(video, [label])[0])
