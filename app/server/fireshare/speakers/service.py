"""Speaker logic: Voice Profiles, suggestions, confirmation, replacing Speakers on (re-)embed.

All functions need an app context. Suggestions are computed at read time, never stored.
"""
import math

from .. import db
from ..corrections import Correction
from ..enrichment.models import DONE, EnrichmentStep
from ..persons import Person, candidate_persons
from . import CONFIRMED, Speaker, VoiceSample
from .overlap import MATCH_THRESHOLD, best_match

SUGGEST_CUTOFF = 0.35


def _norm(v):
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v] if n else list(v)


def cosine(a, b):
    return sum(x * y for x, y in zip(_norm(a), _norm(b)))


def centroids():
    """{person_id: unit centroid of that Person's samples} for everyone with a sample."""
    sums = {}
    for s in VoiceSample.query.all():
        v = _norm(s.embedding)
        if s.person_id not in sums:
            sums[s.person_id] = v
        elif len(sums[s.person_id]) == len(v):
            sums[s.person_id] = [a + b for a, b in zip(sums[s.person_id], v)]
    return {pid: _norm(v) for pid, v in sums.items()}


def suggest(embedding, candidate_ids, profiles):
    """(person_id, score) of the best candidate at or above the cutoff, else None.
    candidate_ids empty means everyone with a Voice Profile."""
    if not embedding:
        return None
    ids = [i for i in candidate_ids if i in profiles] if candidate_ids else list(profiles)
    scored = [(cosine(embedding, profiles[i]), i) for i in ids if len(profiles[i]) == len(embedding)]
    if not scored:
        return None
    score, pid = max(scored, key=lambda t: (t[0], -t[1]))
    return (pid, round(score, 3)) if score >= SUGGEST_CUTOFF else None


def _view(label, person=None, status='anonymous', score=None, has_voice=False):
    """`has_voice`: the label has a Speaker row with an embedding, i.e. a suggestion is possible.
    Without it (a label split off or added in an editor) "no suggestion" is a fact, not a miss."""
    return {'label': label, 'name': person.name if person else None,
            'person_id': person.id if person else None, 'status': status, 'score': score,
            'has_voice': has_voice}


def embed_done(video_id):
    return EnrichmentStep.query.filter_by(video_id=video_id, step='embed', status=DONE).first() is not None


def speaker_views(video, labels):
    """One view per label: confirmed Person, suggested Person with score, or anonymous.
    On a Clip with a Correction the Persons come from the Correction, never from Speaker
    rows; otherwise a confirmation shows as soon as the Speaker exists (Scribe creates it).
    A suggestion needs the embedding `embed` adds to the Speaker row with that label, so a
    label without a row (split off or added in an editor) never has one."""
    rows = {s.label: s for s in Speaker.query.filter_by(video_id=video.video_id)}
    people = {p.id: p for p in Person.query.all()}
    correction = Correction.query.filter_by(video_id=video.video_id).first()
    if correction is not None:
        confirmed = dict(correction.persons or {})
    else:
        confirmed = {label: row.person_id for label, row in rows.items()}
    profiles = candidate_ids = None
    views = []
    for label in labels:
        row = rows.get(label)
        voiced = bool(row is not None and row.embedding)
        if confirmed.get(label) in people:
            views.append(_view(label, people[confirmed[label]], 'confirmed', has_voice=voiced))
        elif row is None:
            views.append(_view(label))
        else:
            if profiles is None:
                profiles = centroids()
                candidate_ids = [p.id for p in candidate_persons(video)]
            hit = suggest(row.embedding, candidate_ids, profiles)
            views.append(_view(label, people[hit[0]], 'suggested', hit[1], voiced) if hit and hit[0] in people
                         else _view(label, has_voice=voiced))
    return views


def set_person(speaker, person):
    """Confirm (or change to) `person`, or clear with None. Replaces the Speaker's sample."""
    VoiceSample.query.filter_by(source_speaker_id=speaker.id).delete()
    speaker.person_id = person.id if person else None
    if person is not None and speaker.embedding:
        db.session.add(VoiceSample(person_id=person.id, embedding=speaker.embedding,
                                   source_speaker_id=speaker.id, origin=CONFIRMED))
    db.session.commit()


def replace_speakers(video_id, new):
    """Rebuild a Clip's Speakers from `new` = {label: {'spans': [...], 'embedding': [...]}}.

    A new Speaker inherits the confirmed Person of the old Speaker whose spans cover at
    least 50% of its own (`overlap.best_match`); the old sample moves to it (or, when
    that old Speaker was already claimed, a fresh confirmed sample is taken). Every other
    old Speaker is deleted; its samples stay with a null source Speaker. On a Clip with a
    Correction nothing carries over: its Persons live in the Correction."""
    corrected = Correction.query.filter_by(video_id=video_id).first() is not None
    old = {s.id: s for s in Speaker.query.filter_by(video_id=video_id)}
    old_spans = {i: [tuple(x) for x in s.spans or []] for i, s in old.items()}
    old_person = {i: s.person_id for i, s in old.items()}
    inherit = {}  # new label -> old speaker id
    for label, data in new.items():
        match = best_match([tuple(x) for x in data['spans']], old_spans, MATCH_THRESHOLD)
        if not corrected and match is not None and old_person[match] is not None:
            inherit[label] = match
    samples = {}
    if old:
        for smp in VoiceSample.query.filter(VoiceSample.source_speaker_id.in_(list(old))):
            samples.setdefault(smp.source_speaker_id, []).append(smp)
            smp.source_speaker_id = None
    for s in old.values():
        db.session.delete(s)
    db.session.flush()
    claimed = set()
    for label, data in new.items():
        row = Speaker(video_id=video_id, label=label, embedding=data.get('embedding'), spans=data['spans'])
        old_id = inherit.get(label)
        if old_id is not None:
            row.person_id = old_person[old_id]
        db.session.add(row)
        db.session.flush()
        if old_id is not None:
            if old_id not in claimed and samples.get(old_id):
                claimed.add(old_id)
                for smp in samples[old_id]:
                    smp.source_speaker_id = row.id
            elif row.embedding:
                db.session.add(VoiceSample(person_id=row.person_id, embedding=row.embedding,
                                           source_speaker_id=row.id, origin=CONFIRMED))
    db.session.commit()


def delete_for_video(video_id):
    """A deleted Clip takes its Speakers and the voice samples taken from them along.
    Stages the deletes only; the caller commits."""
    ids = [i for (i,) in db.session.query(Speaker.id).filter_by(video_id=video_id)]
    if ids:
        VoiceSample.query.filter(VoiceSample.source_speaker_id.in_(ids)).delete(synchronize_session=False)
        Speaker.query.filter(Speaker.id.in_(ids)).delete(synchronize_session=False)
