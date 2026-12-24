"""Session-authenticated Speaker endpoints (used by the clip page's Speaker control).

GET  /api/clips/<video_id>/speakers            -> {speakers: [view], persons: [{id, name}]}
PUT  /api/clips/<video_id>/speakers/<label>    body {person_id: int | null} -> view + {correction}
A view is {label, name, person_id, status: confirmed|suggested|anonymous, score}.
Labels are those of the effective Transcript (the Correction's, if the Clip has one).
PUT confirms, changes (a different person_id) or clears (null) the Speaker's Person; it
needs the review right on the Clip (`User.can_review`). On a Clip
with a Correction it writes the Person into the Correction as a save (who and when) and
leaves the Speaker rows alone; otherwise it sets the Speaker row's Person. It is never refused
as outdated. `correction` in the answer is the Correction it wrote into, with its new revision:
{id, revision, created_at, saved_by, saved_at}, or null on a Clip without one.
404 for an unknown Clip, label or Person. Naming sends a reviewed or skipped Clip back to
awaiting review.

POST /api/voices/identify   multipart: `audio` (16 kHz mono PCM WAV, at most 5 min) and
`excerpts` (JSON `[{id, startS, endS}]` in the audio's timeline)
  -> {excerpts: [{id, match: {personId, tagId, name, score} | null}]}, in request order.
Session or API token (no clip, no upload permission). Stateless: nothing is stored, the
audio is deleted before the answer, and Voice Profiles learn nothing from it. 400 for
malformed input or an excerpt outside the audio, 413 for too long audio, 503 when the
embedder's dependencies are missing.
"""
from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required

from .. import db
from ..api.decorators import find_clip, reviewable_clip
from ..api.upload_tokens import accepts_api_token
from ..corrections import service as corrections
from ..persons import Person
from ..review import service as review
from . import Speaker
from .identify import MAX_BYTES, IdentifyError, identify
from .service import set_person, speaker_views

speakers_api = Blueprint('speakers_api', __name__, url_prefix='/api/clips')
voices_api = Blueprint('voices_api', __name__, url_prefix='/api/voices')


def _labels(video_id):
    return list((corrections.effective_transcript(video_id) or {}).get('speakers', []))


@speakers_api.route('/<video_id>/speakers', methods=['GET'])
@accepts_api_token
@login_required
def list_speakers(video_id):
    video = find_clip(video_id)
    if video is None:
        return jsonify(error='Clip not found.'), 404
    persons = sorted(Person.query.all(), key=lambda p: p.name.lower())
    return jsonify(speakers=speaker_views(video, _labels(video_id)),
                   persons=[{'id': p.id, 'name': p.name} for p in persons])


@speakers_api.route('/<video_id>/speakers/<label>', methods=['PUT'])
@accepts_api_token
@login_required
def set_speaker_person(video_id, label):
    video, error = reviewable_clip(video_id)
    if error:
        return error
    data = request.get_json(silent=True) or {}
    person_id = data.get('person_id')
    person = None
    if person_id is not None:
        person = db.session.get(Person, person_id) if isinstance(person_id, int) \
            and not isinstance(person_id, bool) else None
        if person is None:
            return jsonify(error='Person not found.'), 404
    corrections.lock_writes()  # a Correction started or saved meanwhile must not be missed
    correction = corrections.get(video_id)
    written = previous = None
    if correction is not None:
        if correction.saved_by_id != current_user.id:
            previous = corrections.saved(correction)['saved_by']
        written = corrections.name_speaker(correction, label, person, current_user)
        if written is None:
            db.session.rollback()
            return jsonify(error='Speaker not found.'), 404
    else:
        row = Speaker.query.filter_by(video_id=video_id, label=label).first()
        if row is None:
            db.session.rollback()
            return jsonify(error='Speaker not found.'), 404
        review.edited(video_id, current_user)  # committed by set_person
        set_person(row, person)
    return jsonify(**speaker_views(video, [label])[0], correction=written, previous_saved_by=previous)


@voices_api.route('/identify', methods=['POST'])
@accepts_api_token
@login_required
def identify_voices():
    from ..enrichment.steps.embed import ADAPTER, EmbedderUnavailable
    audio = request.files.get('audio')
    if audio is None:
        return jsonify(error='audio file is required.'), 400
    if request.content_length is not None and request.content_length > MAX_BYTES:
        return jsonify(error='Audio is too long.'), 413
    try:
        return jsonify(identify(audio, request.form.get('excerpts'), ADAPTER.embedder))
    except IdentifyError as e:
        return jsonify(error=e.message), e.status
    except EmbedderUnavailable as e:
        return jsonify(error=str(e)), 503
