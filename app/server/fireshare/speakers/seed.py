"""Seed import of hand-labelled Speakers (admin CLI `import-speaker-labels`).

Label data is personal and stays local; nothing here reads a fixed path. Input: a JSON
list (or `{"clips": [...]}`) of per-clip entries, or a directory of per-clip `*.json`:

    {"id": "<video_id>",
     "speakers": {"<scribe label>": "<person name>" | "mixed" | "?" | "not a person"},
     "words": [{"start": 0.0, "end": 1.2, "speaker_label": "<scribe label>"}, ...]}

`words` are the labelled Scribe run's words (entries with a `type` other than "word"
are ignored). Each labelled label's word spans are matched onto the Clip's enriched
Speakers with the same >= 50% overlap rule as the Scribe re-run; a match is confirmed
with a `seed` voice sample. Idempotent.
"""
import json
from pathlib import Path

from .. import db
from ..persons import Person
from . import SEED, Speaker, VoiceSample
from .overlap import MATCH_THRESHOLD, best_match, merge_spans
from .service import embed_done

NOT_A_PERSON = {'mixed', '?', 'not a person', ''}


def load(path):
    """Entries from a JSON file (list or {"clips": [...]}) or a directory of JSON files."""
    p = Path(path)
    if p.is_dir():
        return [json.loads(f.read_text()) for f in sorted(p.glob('*.json'))]
    data = json.loads(p.read_text())
    return data['clips'] if isinstance(data, dict) and 'clips' in data else data


def _spans(words, label):
    return merge_spans([(w['start'], w['end']) for w in words
                        if w.get('speaker_label') == label and w.get('type', 'word') == 'word'
                        and w.get('start') is not None and w.get('end') is not None])


def _seeded(speaker):
    """A sample already stands for this Speaker: one tied to it, or a seed sample whose Speaker
    was rebuilt since (source lost) with the very same embedding."""
    if VoiceSample.query.filter_by(source_speaker_id=speaker.id).first():
        return True
    return any(s.embedding == speaker.embedding for s in
               VoiceSample.query.filter_by(person_id=speaker.person_id, origin=SEED, source_speaker_id=None))


def import_labels(entries):
    """Apply label entries; returns {'imported': n, 'already': n, 'skipped': [(clip, label, why)]}."""
    people = {p.name.strip().lower(): p for p in Person.query.all()}
    report = {'imported': 0, 'already': 0, 'skipped': []}

    def skip(vid, label, why):
        report['skipped'].append((vid, label, why))

    for entry in entries:
        vid = entry.get('id')
        rows = ({s.id: s for s in Speaker.query.filter_by(video_id=vid)}
                if vid and embed_done(vid) else {})
        spans = {i: [tuple(x) for x in s.spans or []] for i, s in rows.items()}
        for label, name in (entry.get('speakers') or {}).items():
            name = (name or '').strip()
            if name.lower() in NOT_A_PERSON:
                skip(vid, label, f'not a single person ({name or "empty"})')
                continue
            person = people.get(name.lower())
            if person is None:
                skip(vid, label, f'no Person named {name!r}')
                continue
            if not rows:
                skip(vid, label, 'clip not enriched')
                continue
            match = best_match(_spans(entry.get('words') or [], label), spans, MATCH_THRESHOLD)
            if match is None:
                skip(vid, label, 'no Speaker overlaps by at least 50%')
                continue
            speaker = rows[match]
            if not speaker.embedding:
                skip(vid, label, 'Speaker has no embedding')
            elif speaker.person_id not in (None, person.id):
                skip(vid, label, 'Speaker already confirmed as someone else')
            elif speaker.person_id == person.id and _seeded(speaker):
                report['already'] += 1
            else:
                speaker.person_id = person.id
                db.session.add(VoiceSample(person_id=person.id, embedding=speaker.embedding,
                                           source_speaker_id=speaker.id, origin=SEED))
                db.session.commit()
                report['imported'] += 1
    return report
