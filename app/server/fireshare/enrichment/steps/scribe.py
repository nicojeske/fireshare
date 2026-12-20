"""scribe: ElevenLabs Scribe v3 speech-to-text -> Transcript (Speakers, turns, words, laughter).

Seams: `assemble_keyterms` (what Scribe is told to expect), `normalise` (raw reply ->
our schema), and `ScribeClient.transcribe` (the HTTP call; tests swap `ADAPTER.client`).
All times are source seconds. Scribe's own name inference is never requested and any
`speaker_names` in a reply are dropped.
"""
from bisect import bisect_left, bisect_right
import os
import re
import subprocess
import tempfile
from pathlib import Path

import requests

from ... import db
from ...models import VideoGameLink
from ...review import service as review
from ...speakers.overlap import speaker_spans
from ...speakers.service import replace_speakers
from ...util import has_audio_stream
from ..models import EnrichmentStep
from ..providers import Adapter
from ..registry import register_step

API_URL = 'https://api.elevenlabs.io/v1/speech-to-text'
MODEL_ID = 'scribe_v3'

# ElevenLabs API reference for `keyterms` (speech-to-text convert): at most 1000 terms,
# each at most 50 characters and at most 5 words, none containing < > { } [ ] \ .
# The page states these for the endpoint, not per model, so they are the limits assumed
# for Scribe v3. Change here if the provider says otherwise.
MAX_KEYTERMS = 1000
MAX_KEYTERM_CHARS = 50
MAX_KEYTERM_WORDS = 5
_FORBIDDEN = re.compile(r'[<>{}\[\]\\]')

_LAUGH = ('lach', 'laugh')  # "(lacht)", "(laughter)"
UNKNOWN_SPEAKER = 'speaker_unknown'
TURN_GAP_S = 2.0  # a pause this long within one Speaker starts a new turn
# A word whose logprob is below this is shown as unsure. In the Scribe A/B test (10
# hand-corrected clips, tools/scribe_ab) it caught 32 of 55 wrong words and flagged
# 19 of 670 correct ones.
UNSURE_LOGPROB = -0.5


def is_unsure(word):
    lp = word.get('logprob')
    return isinstance(lp, (int, float)) and lp < UNSURE_LOGPROB


def group_turns(words, word_text=lambda w: w['text']):
    """Words -> turns, ordered by start (turns may overlap: Crosstalk). Word `w` of Speaker S
    joins S's latest turn when the pause since its end is at most TURN_GAP_S and no word of
    another Speaker lies wholly in that pause; otherwise it starts a new turn. Another
    Speaker ends a turn only by speaking in one of its pauses, not by talking over it.
    `word_text` renders each word into the turn's text."""
    words = sorted(words, key=lambda w: w['start'])
    starts = [u['start'] for u in words]
    turns, latest = [], {}
    for w in words:
        t = latest.get(w['speaker'])
        if t and w['start'] - t['end'] <= TURN_GAP_S and not any(
                u['speaker'] != w['speaker'] and u['end'] <= w['start']
                for u in words[bisect_left(starts, t['end']):bisect_right(starts, w['start'])]):
            t['end'] = max(t['end'], w['end'])
            t['text'] += ' ' + word_text(w)
        else:
            t = {'speaker': w['speaker'], 'start': w['start'], 'end': w['end'], 'text': word_text(w)}
            turns.append(t)
            latest[w['speaker']] = t
    return turns


def _keyterm_ok(term):
    return (0 < len(term) <= MAX_KEYTERM_CHARS and len(term.split()) <= MAX_KEYTERM_WORDS
            and not _FORBIDDEN.search(term))


def assemble_keyterms(lore_terms, person_names, game_title):
    """Game title, person names, then Lore Terms; unusable terms dropped, duplicates
    removed (case-insensitive), cut to MAX_KEYTERMS. Earlier kinds win when cut."""
    out, seen = [], set()
    for raw in [game_title, *person_names, *lore_terms]:
        term = ' '.join((raw or '').split())
        if not _keyterm_ok(term) or term.lower() in seen:
            continue
        seen.add(term.lower())
        out.append(term)
    return out[:MAX_KEYTERMS]


def normalise(raw):
    """Scribe v3 reply -> {language, speakers, turns, words, laughter}; a word keeps Scribe's
    `logprob` (its confidence) when the reply has one. Raises ValueError
    on a reply that is not a transcription at all. No speech is a valid empty result."""
    if not isinstance(raw, dict) or not isinstance(raw.get('words'), list):
        raise ValueError('Scribe reply has no words list')
    words, laughter = [], []
    for w in raw['words']:
        if not isinstance(w, dict):
            raise ValueError('Scribe reply has a malformed word entry')
        kind, text = w.get('type'), w.get('text')
        start, end = w.get('start'), w.get('end')
        if kind == 'spacing' or not isinstance(text, str):
            continue
        if not isinstance(start, (int, float)) or not isinstance(end, (int, float)):
            continue
        speaker = w.get('speaker_id') or UNKNOWN_SPEAKER
        if kind == 'audio_event':
            if any(k in text.lower() for k in _LAUGH):
                laughter.append({'start': round(start, 3), 'end': round(end, 3), 'speaker': speaker})
        elif kind in (None, 'word'):
            word = {'text': text, 'start': round(start, 3), 'end': round(end, 3), 'speaker': speaker}
            if isinstance(w.get('logprob'), (int, float)):
                word['logprob'] = round(w['logprob'], 3)
            words.append(word)
    words.sort(key=lambda w: w['start'])
    turns = group_turns(words)
    language = raw.get('language_code')
    return {'language': language if isinstance(language, str) else None,
            'speakers': sorted({w['speaker'] for w in words}),
            'turns': turns, 'words': words, 'laughter': laughter}


class ScribeClient:
    def transcribe(self, audio_path, keyterms):
        form = [('model_id', MODEL_ID), ('language_code', 'de'), ('secondary_language_codes', 'en'),
                ('diarize', 'true'), ('tag_audio_events', 'true'), ('timestamps_granularity', 'word')]
        form += [('keyterms', t) for t in keyterms]
        with open(audio_path, 'rb') as f:
            resp = requests.post(API_URL, headers={'xi-api-key': os.getenv('ELEVENLABS_API_KEY', '')},
                                 data=form, files={'file': (Path(audio_path).name, f, 'audio/ogg')},
                                 timeout=600)
        if resp.status_code != 200:
            raise RuntimeError(f'Scribe HTTP {resp.status_code}: {resp.text[:200]}')
        return resp.json()


def extract_audio(media_path, out_path):
    """Small mono Opus extract (32 kbit/s)."""
    proc = subprocess.run(
        ['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', str(media_path), '-vn', '-ac', '1',
         '-ar', '16000', '-c:a', 'libopus', '-b:a', '32k', str(out_path)],
        capture_output=True, text=True, timeout=600)
    if proc.returncode != 0:
        raise RuntimeError(f'ffmpeg audio extract failed: {proc.stderr[-300:]}')


def clip_keyterms(video_id):
    from ...group_lore import get_group_lore
    from ...persons import person_tag_names
    link = VideoGameLink.query.filter_by(video_id=video_id).first()
    game = link.game.name if link and link.game else None
    lore = get_group_lore()
    return assemble_keyterms(lore['terms'], person_tag_names(), game), lore['hash']


class ScribeAdapter(Adapter):
    provider = 'elevenlabs'
    model = MODEL_ID
    prompt_version = '1'

    def __init__(self, client=None):
        self.client = client or ScribeClient()

    def run(self, inp):
        keyterms, lore_hash = clip_keyterms(inp.video_id)
        EnrichmentStep.query.filter_by(video_id=inp.video_id, step='scribe').update(
            {'lore_hash': lore_hash or None})
        db.session.commit()
        if has_audio_stream(inp.media_path) is False:
            output = normalise({'words': []})
            review.scribe_done(inp.video_id, output)
            return {'skipped': 'no audio stream'}, output
        with tempfile.TemporaryDirectory(prefix='scribe-') as tmp:
            audio = Path(tmp) / f'{inp.video_id}.ogg'
            extract_audio(inp.media_path, audio)
            raw = self.client.transcribe(audio, keyterms)
        output = normalise(raw)
        # Speakers exist as soon as the Transcript does, so a confirmed Person carries
        # over a re-run without waiting for `embed` (which only adds the embeddings).
        replace_speakers(inp.video_id, {label: {'spans': [list(s) for s in spans], 'embedding': None}
                                        for label, spans in speaker_spans(output['words']).items()})
        review.scribe_done(inp.video_id, output)  # committed with the step's result
        return raw, output


ADAPTER = ScribeAdapter()
register_step('scribe', prerequisites=(), adapter=ADAPTER)
