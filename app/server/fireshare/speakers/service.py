"""Speaker logic: Voice Profiles, suggestions, confirmation, replacing Speakers on (re-)embed.

All functions need an app context. Suggestions are computed at read time, never stored.
"""
import math

from .. import db
from ..corrections import Correction
from ..enrichment.models import DONE, RUNNING, EnrichmentStep
from ..persons import Person, candidate_persons
from . import CONFIRMED, SEED, Speaker, VoiceSample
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


def persons_of_rows(video_id, labels):
    """{label: person id} of the named Speaker rows among `labels`."""
    rows = Speaker.query.filter(Speaker.video_id == video_id, Speaker.label.in_(labels),
                                Speaker.person_id.isnot(None))
    return {row.label: row.person_id for row in rows}


def set_person(speaker, person):
    """Confirm (or change to) `person`, or clear with None. Writes no voice sample: Voice
    Profiles learn only at Mark reviewed (`learn`)."""
    speaker.person_id = person.id if person else None
    db.session.commit()


def learn(video_id):
    """Stage: replace the Clip's confirmed voice samples with one per Speaker that has a
    Person and an embedding (seed samples stay). Called at Mark reviewed, so reviewing a
    Clip twice never counts it twice."""
    rows = Speaker.query.filter_by(video_id=video_id).all()
    _drop_samples([s.id for s in rows])
    known = {i for (i,) in db.session.query(Person.id)}
    for s in rows:
        if s.person_id in known and s.embedding:
            db.session.add(VoiceSample(person_id=s.person_id, embedding=s.embedding,
                                       source_speaker_id=s.id, origin=CONFIRMED))


def add_sample(person_id, embedding, origin=CONFIRMED, source_speaker_id=None):
    """Stage: add one voice sample directly. Without a source Speaker a confirmed sample is
    an orphan, the shape older re-runs left behind (see migration fork_013)."""
    db.session.add(VoiceSample(person_id=person_id, embedding=embedding, origin=origin,
                               source_speaker_id=source_speaker_id))


def learn_at_review(video_id):
    """Stage: Voice Profile learning at Mark reviewed. Without a Correction the Speakers'
    embeddings are current and the Clip's samples are replaced at once (`learn`). With one,
    `embed` is queued: it rebuilds the Speakers from the Correction's labels and Persons,
    and learns when done (`learn_after_embed`). A running embed is left alone; it learns
    when it finishes too."""
    if Correction.query.filter_by(video_id=video_id).first() is None:
        learn(video_id)
        return
    row = EnrichmentStep.query.filter_by(video_id=video_id, step='embed').first()
    if row is None:
        db.session.add(EnrichmentStep(video_id=video_id, step='embed'))
    elif row.status != RUNNING:
        row.reset()


def learn_after_embed(video_id):
    """Stage: an `embed` run that rebuilt a reviewed Clip's Speakers learns from them, with
    or without a Correction: the second half of Mark reviewed, and what makes up for the
    confirmed samples the rebuild just deleted."""
    from ..review import REVIEWED
    from ..review.service import get as review_of
    row = review_of(video_id)
    if row is not None and row.state == REVIEWED:
        learn(video_id)


def _drop_samples(speaker_ids):
    """Stage: delete the confirmed voice samples taken from these Speakers. Seed samples
    (hand-labelled, imported) are never taken away by a rebuild, revert or re-review."""
    if speaker_ids:
        VoiceSample.query.filter(VoiceSample.source_speaker_id.in_(list(speaker_ids)),
                                 VoiceSample.origin == CONFIRMED).delete(synchronize_session=False)


def _release_seeds(speaker_ids):
    """Stage: seed samples of Speakers about to be deleted lose their source (SQLite does
    not enforce the foreign key's SET NULL, and a stale id could be handed to a new Speaker)."""
    if speaker_ids:
        VoiceSample.query.filter(VoiceSample.source_speaker_id.in_(list(speaker_ids)),
                                 VoiceSample.origin == SEED) \
            .update({'source_speaker_id': None}, synchronize_session=False)


def replace_speakers(video_id, new):
    """Rebuild a Clip's Speakers from `new` = {label: {'spans': [...], 'embedding': [...]}}.

    The old Speakers are deleted with their confirmed samples, which `embed` learns again
    when the Clip is reviewed (`learn_after_embed`); seed samples stay. On a Clip with a Correction each new Speaker takes its
    Person from the Correction; otherwise it inherits the Person of the old Speaker whose
    spans cover at least 50% of its own (`overlap.best_match`), without a sample."""
    correction = Correction.query.filter_by(video_id=video_id).first()
    old = Speaker.query.filter_by(video_id=video_id).all()
    old_spans = {s.id: [tuple(x) for x in s.spans or []] for s in old}
    old_person = {s.id: s.person_id for s in old}
    persons = {}  # new label -> Person id
    for label, data in new.items():
        if correction is not None:
            persons[label] = (correction.persons or {}).get(label)
        else:
            match = best_match([tuple(x) for x in data['spans']], old_spans, MATCH_THRESHOLD)
            persons[label] = old_person[match] if match is not None else None
    known = {i for (i,) in db.session.query(Person.id)}
    _drop_samples(old_spans)
    _release_seeds(old_spans)
    for s in old:
        db.session.delete(s)
    db.session.flush()
    for label, data in new.items():
        pid = persons[label]
        db.session.add(Speaker(video_id=video_id, label=label, embedding=data.get('embedding'),
                               spans=data['spans'], person_id=pid if pid in known else None))
    db.session.commit()


def delete_samples_for_video(video_id):
    """Stage: delete the confirmed voice samples taken from a Clip's Speakers (Revert to
    Scribe, forced re-run); seed samples and the Speakers stay. The caller commits."""
    _drop_samples([i for (i,) in db.session.query(Speaker.id).filter_by(video_id=video_id)])


def delete_for_video(video_id):
    """A deleted Clip takes its Speakers and the voice samples taken from them along.
    Stages the deletes only; the caller commits."""
    ids = [i for (i,) in db.session.query(Speaker.id).filter_by(video_id=video_id)]
    if ids:
        VoiceSample.query.filter(VoiceSample.source_speaker_id.in_(ids)).delete(synchronize_session=False)
        Speaker.query.filter(Speaker.id.in_(ids)).delete(synchronize_session=False)
