"""Session-authenticated Correction endpoints (used by the timeline editors).

PUT    /api/clips/<video_id>/correction
       body {extends: <correction id> | null, revision?: int | null, words: [word], persons: {label: person_id | null}}
       A word is {text, start, end, speaker, logprob?, unsure?}; send `logprob` and `unsure`
       only on untouched words.
       `extends: null` starts a Correction (201); if one exists already it is overwritten
       (last write wins, 200). `extends: <id>` overwrites that Correction (200), or, when it
       no longer exists (reverted, or replaced by a newer one), is refused with
       409 {error, code: 'correction_reset'} and nothing is stored.
       `revision` is the revision of the Correction the save was made on, null (with
       `extends: null`) when there was none. If that is not the current state, the save is
       refused with 409 {error, code: 'correction_outdated', id, revision, created_at,
       saved_by, saved_at, by_you} (the current Correction; `by_you`: the caller's own account
       saved it last) and nothing is stored. A save without
       the key is never refused as outdated.
       -> {id, revision, created_at, saved_by, saved_at}. 400 on a malformed body.
       A save that starts the Correction keeps the name of every Speaker with words that
       `persons` leaves out (null clears it), and then answers `kept_persons` {label: person_id}.
DELETE /api/clips/<video_id>/correction   Revert to Scribe: deletes the Correction -> 204.
       Optional query `revision=<int>|null` and `extends=<id>`: what the revert is based on. If
       the Correction there is now is another one or has another revision, it is refused with
       409 correction_outdated as above and nothing is deleted.
A save or revert sends a reviewed or skipped Clip back to awaiting review.
POST   /api/clips/<video_id>/scribe/force-rerun   The forced Scribe re-run -> 200 {count}. Deletes the
       Clip's Correction, sets awaiting review (gemini held again) and re-runs scribe and its
       dependents. Session only (a token is 401); 400 for a Highlight Compilation.
A save or revert needs the review right on the Clip (`User.can_review`), the forced re-run edit
rights (edit_own / edit_any): 403 otherwise, 404 for an unknown Clip.
"""
from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required

from ..api.decorators import editable_clip, reviewable_clip
from ..api.upload_tokens import accepts_api_token
from ..enrichment import admin
from . import service

corrections_api = Blueprint('corrections_api', __name__, url_prefix='/api/clips')

RESET = 'correction_reset'
OUTDATED = 'correction_outdated'


def _outdated(e):
    return jsonify(error='The correction was changed since this version was loaded.', code=OUTDATED,
                   by_you=e.saved_by_id == current_user.id, **e.current), 409


@corrections_api.route('/<video_id>/correction', methods=['PUT'])
@accepts_api_token
@login_required
def save_correction(video_id):
    video, error = reviewable_clip(video_id)
    if error:
        return error
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or 'extends' not in data:
        return jsonify(error='Say which Correction this save extends (null to start one).'), 400
    extends = data['extends']
    if extends is not None and not isinstance(extends, str):
        return jsonify(error='extends must be a Correction id or null.'), 400
    revision = data.get('revision', service.ANY_REVISION)
    if revision is not service.ANY_REVISION and (revision is not None if extends is None else type(revision) is not int):
        return jsonify(error='revision must be the revision of the Correction in extends, or null with extends null.'), 400
    try:
        words = service.parse_words(data.get('words'))
        persons = service.parse_persons(data.get('persons', {}))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    try:
        stored, created, kept = service.save(video.video_id, words, persons, extends, current_user, revision)
    except service.CorrectionReset:
        return jsonify(error='The correction was reset.', code=RESET), 409
    except service.CorrectionOutdated as e:
        return _outdated(e)
    if kept:
        stored = {**stored, 'kept_persons': kept}
    return jsonify(stored), 201 if created else 200


@corrections_api.route('/<video_id>/correction', methods=['DELETE'])
@accepts_api_token
@login_required
def revert_correction(video_id):
    video, error = reviewable_clip(video_id)
    if error:
        return error
    revision = request.args.get('revision')
    if revision is None:
        revision = service.ANY_REVISION
    elif revision == 'null':
        revision = None
    elif revision.isascii() and revision.isdigit():
        revision = int(revision)
    else:
        return jsonify(error='revision must be a number, or null.'), 400
    try:
        service.revert(video.video_id, current_user, request.args.get('extends'), revision)
    except service.CorrectionOutdated as e:
        return _outdated(e)
    return '', 204


@corrections_api.route('/<video_id>/scribe/force-rerun', methods=['POST'])
@login_required
def force_rerun_scribe(video_id):
    video, error = editable_clip(video_id)
    if error:
        return error
    try:
        return jsonify(count=admin.force_rerun_scribe(video.video_id, current_user))
    except admin.EnrichmentError as e:
        return jsonify(error=str(e)), 400
