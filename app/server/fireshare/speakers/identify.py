"""Identify: which Person speaks in each excerpt of an audio file, for SteamReplay.

Stateless: the audio goes to a temp file that is deleted before the answer, and nothing
is written to the database. Matching reuses the Voice Profiles (`service.centroids`,
`service.suggest`) and the embedder `embed` uses (`embed.ADAPTER.embedder`, one span set
per excerpt; it pads each span by 0.1 s). Needs an app context. The match cutoff belongs
to `service.suggest` (`SUGGEST_CUTOFF`); nothing here repeats it.
"""
import json
import tempfile
import wave
from pathlib import Path

from ..persons import Person
from .service import centroids, suggest

MAX_AUDIO_S = 300.0  # a bit above the client's ~3 min of speech
SAMPLE_RATE = 16000
BYTES_PER_SAMPLE = 2  # 16-bit mono
UPLOAD_OVERHEAD_BYTES = 1_000_000  # the WAV header and the multipart form around the samples
MAX_BYTES = int(MAX_AUDIO_S * SAMPLE_RATE * BYTES_PER_SAMPLE) + UPLOAD_OVERHEAD_BYTES


class IdentifyError(Exception):
    def __init__(self, message, status):
        super().__init__(message)
        self.message, self.status = message, status


def parse_excerpts(raw):
    """[(id, start, end)] from the JSON list `[{id, startS, endS}]`; IdentifyError(400) otherwise."""
    try:
        data = json.loads(raw or '')
    except (TypeError, ValueError):
        raise IdentifyError('excerpts must be a JSON list.', 400)
    if not isinstance(data, list) or not data:
        raise IdentifyError('excerpts must be a non-empty JSON list.', 400)
    out = []
    for item in data:
        if not isinstance(item, dict) or 'id' not in item:
            raise IdentifyError('Each excerpt needs id, startS and endS.', 400)
        start, end = item.get('startS'), item.get('endS')
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in (start, end)):
            raise IdentifyError('startS and endS must be numbers.', 400)
        if not 0 <= start < end:
            raise IdentifyError('An excerpt needs 0 <= startS < endS.', 400)
        out.append((item['id'], float(start), float(end)))
    return out


def audio_seconds(path):
    """Duration of a 16 kHz mono 16-bit WAV; IdentifyError(400) for anything else."""
    try:
        with wave.open(str(path), 'rb') as f:
            if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (SAMPLE_RATE, 1, 2):
                raise IdentifyError('Audio must be 16 kHz mono 16-bit PCM WAV.', 400)
            return f.getnframes() / SAMPLE_RATE
    except (wave.Error, EOFError):
        raise IdentifyError('Audio is not a readable WAV file.', 400)


def identify(audio_file, excerpts_raw, embedder):
    """{'excerpts': [{id, match: {personId, tagId, name, score} | None}]} in request order.
    `audio_file` is a werkzeug FileStorage. Raises IdentifyError (400/413); lets the
    embedder's own errors through."""
    excerpts = parse_excerpts(excerpts_raw)
    with tempfile.TemporaryDirectory(prefix='identify-') as tmp:
        wav = Path(tmp) / 'audio.wav'
        audio_file.save(wav)
        seconds = audio_seconds(wav)
        if seconds > MAX_AUDIO_S:
            raise IdentifyError(f'Audio is longer than {MAX_AUDIO_S:.0f} s.', 413)
        if any(end > seconds for _, _, end in excerpts):
            raise IdentifyError('An excerpt lies outside the audio.', 400)
        profiles = centroids()
        vectors = embedder.embed(wav, {str(i): [(s, e)] for i, (_, s, e) in enumerate(excerpts)}) \
            if profiles else {}
    people = {p.id: p for p in Person.query.all()}
    out = []
    for i, (eid, _, _) in enumerate(excerpts):
        hit = suggest(vectors.get(str(i)), [], profiles)
        person = people.get(hit[0]) if hit else None
        out.append({'id': eid, 'match': {'personId': person.id, 'tagId': person.tag_id,
                                         'name': person.name, 'score': hit[1]} if person else None})
    return {'excerpts': out}
