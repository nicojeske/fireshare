"""Correction logic: the effective Transcript every reader uses, save and revert.

All functions need an app context.
"""
import math

from .. import db
from ..clock import iso, utcnow
from ..enrichment.models import DONE, EnrichmentStep
from ..enrichment.steps.scribe import group_turns
from ..persons import Person
from ..review import service as review
from . import Correction, new_id

MAX_LABEL = 64  # the Speaker label column's length


class CorrectionReset(Exception):
    """The save extends a Correction that no longer exists (reverted, or replaced since)."""


def get(video_id):
    return Correction.query.filter_by(video_id=video_id).first()


def saved(correction):
    """{saved_by, saved_at} of a Correction's last save; both None for none."""
    if correction is None:
        return {'saved_by': None, 'saved_at': None}
    return {'saved_by': correction.saved_by.mention_json() if correction.saved_by else None,
            'saved_at': iso(correction.saved_at)}


def meta(correction):
    """{id, created_at, saved_by, saved_at} of a Correction, None for none."""
    if correction is None:
        return None
    return {'id': correction.id, 'created_at': iso(correction.created_at), **saved(correction)}


def _labels(correction):
    return sorted({w['speaker'] for w in correction.words} | set(correction.persons or {}))


def effective_transcript(video_id):
    """The Transcript of a Clip, in the shape of Scribe's normalised output ({language,
    speakers, turns, words, laughter}): the Correction's words if one exists, whatever the
    scribe step's status, else the done scribe output; None when there is neither. Turns
    are rebuilt from the words; language and laughter always follow Scribe."""
    correction = get(video_id)
    row = EnrichmentStep.query.filter_by(video_id=video_id, step='scribe').first()
    out = (row.output or {}) if row else {}
    if correction is None:
        return out if row is not None and row.status == DONE and 'words' in out else None
    words = sorted(correction.words, key=lambda w: w['start'])
    return {'language': out.get('language'), 'speakers': _labels(correction),
            'turns': group_turns(words), 'words': words, 'laughter': out.get('laughter', [])}


def _number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _label(v):
    return isinstance(v, str) and 0 < len(v) <= MAX_LABEL


def parse_words(raw):
    """A save's word list -> stored words (text, start, end, speaker, logprob if given).
    ValueError on anything that is not such a list."""
    if not isinstance(raw, list):
        raise ValueError('words must be a list')
    words = []
    for w in raw:
        if not isinstance(w, dict) or not isinstance(w.get('text'), str) or not _label(w.get('speaker')) \
                or not _number(w.get('start')) or not _number(w.get('end')):
            raise ValueError('each word needs text, start, end and speaker')
        if w['start'] < 0 or w['end'] < w['start']:
            raise ValueError('a word must not end before it starts')
        word = {'text': w['text'], 'start': w['start'], 'end': w['end'], 'speaker': w['speaker']}
        if 'logprob' in w:
            if not _number(w['logprob']):
                raise ValueError('logprob must be a number')
            word['logprob'] = w['logprob']
        words.append(word)
    words = sorted(words, key=lambda w: (w['start'], w['end']))
    _check_no_self_overlap(words)
    return words


def _check_no_self_overlap(words):
    """ValueError when a Speaker's words overlap (Crosstalk is between Speakers only).
    `words` is sorted by (start, end), so zero-length words at one start pass in any order."""
    ends = {}
    for w in words:
        if w['start'] < ends.get(w['speaker'], 0):
            raise ValueError(f"{w['speaker']} speaks over their own words at {w['start']:g} s")
        ends[w['speaker']] = max(w['end'], ends.get(w['speaker'], 0))


def parse_persons(raw):
    """A save's {label: person id or None}. ValueError on bad labels or unknown Persons."""
    if not isinstance(raw, dict):
        raise ValueError('persons must be an object')
    ids = set()
    for label, pid in raw.items():
        if not _label(label):
            raise ValueError('bad Speaker label')
        if pid is not None:
            if not isinstance(pid, int) or isinstance(pid, bool):
                raise ValueError('person ids must be integers or null')
            ids.add(pid)
    known = {i for (i,) in db.session.query(Person.id).filter(Person.id.in_(ids))} if ids else set()
    if ids - known:
        raise ValueError('Person not found')
    return dict(raw)


def save(video_id, words, persons, extends, user):
    """Store a whole save. `extends` None starts a Correction (or, when one exists already,
    overwrites it: last write wins); an id overwrites that Correction and raises
    CorrectionReset, storing nothing, when it no longer exists. A reviewed or skipped Clip
    goes back to awaiting review. Returns (Correction, created)."""
    correction = get(video_id)
    if extends is not None and (correction is None or correction.id != extends):
        raise CorrectionReset()
    created = correction is None
    now = utcnow()
    if created:
        correction = Correction(id=new_id(), video_id=video_id, created_at=now)
        db.session.add(correction)
    correction.words, correction.persons = words, persons
    correction.saved_by_id, correction.saved_at = user.id, now
    review.edited(video_id, user)
    db.session.commit()
    return correction, created


def name_speaker(correction, label, person, user):
    """Set (or clear, with None) the Person of `label` in a Correction, as a save: records
    who and when, and a reviewed or skipped Clip goes back to awaiting review. False,
    storing nothing, when the Correction has no such label."""
    if label not in _labels(correction):
        return False
    correction.persons = {**(correction.persons or {}), label: person.id if person else None}
    correction.saved_by_id, correction.saved_at = user.id, utcnow()
    review.edited(correction.video_id, user)
    db.session.commit()
    return True


def revert(video_id, user):
    """Revert to Scribe: delete the Clip's Correction (if any) and the Clip's voice samples;
    a reviewed or skipped Clip goes back to awaiting review."""
    from ..speakers.service import delete_samples_for_video
    delete_for_video(video_id)
    delete_samples_for_video(video_id)
    review.edited(video_id, user)
    db.session.commit()


def delete_for_video(video_id):
    """Stage the delete of a Clip's Correction; the caller commits."""
    Correction.query.filter_by(video_id=video_id).delete()
