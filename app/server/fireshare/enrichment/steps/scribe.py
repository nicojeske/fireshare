"""scribe: speech-to-text -> Transcript (Speakers, turns, words, laughter).

Two models hear every Clip, both through OpenRouter: MAI-Transcribe-2.5 writes the words and
Speakers; Scribe v3 adds what MAI does not return, laughter and a second opinion that marks
unsure words. The step keeps the name it had when Scribe did all of it.

Seams: `assemble_keyterms` (what the models are told to expect), `normalise` (raw replies ->
our schema), and `OpenRouterClient.transcribe` (the HTTP call; tests swap `ADAPTER.client`).
All times are source seconds. A model's own guesses at Speaker names are dropped.
"""
import base64
import os
import re
import subprocess
import tempfile
from bisect import bisect_left, bisect_right
from pathlib import Path

import requests

from ... import db, logger
from ...models import VideoGameLink
from ...review import service as review
from ...speakers.overlap import speaker_spans
from ...speakers.service import replace_speakers
from ...util import has_audio_stream
from ..models import EnrichmentStep
from ..providers import Adapter
from ..registry import register_step

API_URL = 'https://openrouter.ai/api/v1/audio/transcriptions'
MAI = 'microsoft/mai-transcribe-2.5'
SCRIBE = 'elevenlabs/scribe-v3'
# Model -> (the only provider allowed to serve it, that provider's options).
PROVIDERS = {
    MAI: ('azure', {'profanityFilterMode': 'None'}),  # the default masks swearing as ****
    SCRIBE: ('elevenlabs', {'secondary_language_codes': ['en'], 'tag_audio_events': True}),
}
SCRIBE_TRIES = 2  # a Clip without Scribe's reply is still transcribed, so it gets no step retry

# ElevenLabs API reference for `keyterms` (speech-to-text convert): at most 1000 terms,
# each at most 50 characters and at most 5 words, none containing < > { } [ ] \ .
# The page states these for the endpoint, not per model, so they are the limits assumed
# for Scribe v3 (MAI took the same lists in our tests). Change here if the provider says otherwise.
MAX_KEYTERMS = 1000
MAX_KEYTERM_CHARS = 50
MAX_KEYTERM_WORDS = 5
_FORBIDDEN = re.compile(r'[<>{}\[\]\\]')

_LAUGH = ('lach', 'laugh')  # "(lacht)", "(laughter)"
UNKNOWN_SPEAKER = 'speaker_unknown'
TURN_GAP_S = 2.0  # a pause this long within one Speaker starts a new turn
SENTENCE_GAP_S = 0.8  # a pause this long ends a sentence even without a full stop
UNSURE_LOGPROB = -0.5  # Transcripts from Scribe alone: a word below this is shown as unsure
ALIGN_WORDS = 500  # words compared at a time
CONFIDENT = 0.6  # Scribe's `confidence` through OpenRouter is exp(logprob): the same threshold


def is_unsure(word):
    """Marked `unsure` (MAI and Scribe disagree) or, in a Transcript from Scribe alone, a low
    `logprob`."""
    if word.get('unsure') is True:
        return True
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


def _number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _transcript(words, laughter, language):
    words = sorted(words, key=lambda w: w['start'])
    return {'language': language if isinstance(language, str) else None,
            'speakers': sorted({w['speaker'] for w in words}),
            'turns': group_turns(words), 'words': words, 'laughter': laughter}


def _reply_words(raw, model):
    """The timed word entries of an OpenRouter reply, by start. ValueError when it is not a
    transcription; no speech is a valid empty list."""
    if not isinstance(raw, dict) or not (isinstance(raw.get('words'), list) or isinstance(raw.get('text'), str)):
        raise ValueError(f'{model} reply is not a transcription')
    entries = raw.get('words') or []
    if not entries and (raw.get('text') or '').strip():
        raise ValueError(f'{model} reply has text but no words')
    if not all(isinstance(w, dict) for w in entries):
        raise ValueError(f'{model} reply has a malformed word entry')
    return sorted((w for w in entries if isinstance(w.get('word'), str) and w['word'].strip()
                   and _number(w.get('start')) and _number(w.get('end'))), key=lambda w: w['start'])


def _mai_words(raw):
    return [{'text': w['word'].strip(), 'start': round(w['start'], 3), 'end': round(max(w['start'], w['end']), 3),
             'speaker': UNKNOWN_SPEAKER if w.get('speaker') is None else f"speaker_{w['speaker']}"}
            for w in _reply_words(raw, 'MAI')]


def _scribe_words(raw):
    """(spoken words, laughter) of Scribe's reply. Audio events come between the words, as
    text like "[lacht]"."""
    words, laughter = [], []
    for w in _reply_words(raw, 'Scribe'):
        text = w['word'].strip()
        if w.get('type') == 'audio_event' or re.fullmatch(r'\[.*\]|\(.*\)', text):
            if any(k in text.lower() for k in _LAUGH):
                laughter.append({'start': round(w['start'], 3), 'end': round(w['end'], 3)})
        else:
            words.append({'text': text, 'start': w['start'], 'confidence': w.get('confidence')})
    return words, laughter


def join_sentences(words):
    """Keep sentences whole under Crosstalk. MAI never overlaps words: when two people talk at
    once it alternates between them word by word, which would make every word its own turn. A
    word that another Speaker interrupts mid-sentence is held until its Speaker's next word, so
    the sentence stays one turn and overlaps the other one. `words` are sorted by start."""
    starts = [w['start'] for w in words]
    held, latest = {}, {}
    for i, w in enumerate(words):
        j = latest.get(w['speaker'])
        latest[w['speaker']] = i
        if j is None:
            continue
        prev = words[j]
        if (0 < w['start'] - prev['end'] <= SENTENCE_GAP_S and prev['text'][-1] not in '.!?'
                and any(u['speaker'] != w['speaker'] and u['end'] <= w['start']
                        for u in words[bisect_left(starts, prev['end']):i])):
            held[j] = w['start']
    return [{**w, 'end': held[i]} if i in held else w for i, w in enumerate(words)]


# Spellings of one spoken word, so that only words heard differently count as different.
_SPOKEN = {'is': 'ist', 'nich': 'nicht', 'nix': 'nichts', 'n': 'ein', 'ne': 'eine', 'nen': 'einen',
           'grade': 'gerade', 'zwo': 'zwei', 'ok': 'okay', 's': 'es', 'wollt': 'wollte', 'hab': 'habe', 'ey': 'hey',
           **{str(i): t for i, t in enumerate(('null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben',
                                               'acht', 'neun', 'zehn', 'elf', 'zwölf'))}}


def _heard(text):
    """A word reduced to what was heard: no case, punctuation or stretched letters ("ahhh")."""
    t = re.sub(r'([^\W\d])\1{2,}', r'\1', re.sub(r'[\W_]+', '', text.lower()))
    return _SPOKEN.get(t, t)


def _align(mine, theirs):
    """Minimal edit alignment of two word lists: for each of `mine` the index in `theirs` it
    stands against, or None where `theirs` has no word."""
    cost = [list(range(len(theirs) + 1))]
    for i, a in enumerate(mine, 1):
        above, row = cost[-1], [i]
        for j, b in enumerate(theirs, 1):
            row.append(min(above[j - 1] + (a != b), above[j] + 1, row[j - 1] + 1))
        cost.append(row)
    out, i, j = [None] * len(mine), len(mine), len(theirs)
    while i:
        if j and cost[i][j] == cost[i - 1][j - 1] + (mine[i - 1] != theirs[j - 1]):
            i, j = i - 1, j - 1
            out[i] = j
        elif cost[i][j] == cost[i - 1][j] + 1:
            i -= 1
        else:
            j -= 1
    return out


def mark_unsure(words, scribe_words):
    """Mark each word unsure where Scribe heard nothing, or another word and was sure of it.
    Both lists are sorted by start. On 10 blind-checked Clips (3 runs each, tools/scribe_ab) this
    marked 13% of the words and 66% of the wrong ones; 55% of the marks were on wrong words."""
    mine = [(i, t) for i, w in enumerate(words) if (t := _heard(w['text']))]
    theirs = [(w, t) for w in scribe_words if (t := _heard(w['text']))]
    starts = [w['start'] for w, _ in theirs]
    unsure, done = set(), 0
    for k in range(0, len(mine), ALIGN_WORDS):  # in blocks: the alignment is quadratic
        block, rest = mine[k:k + ALIGN_WORDS], mine[k + ALIGN_WORDS:]
        end = bisect_left(starts, words[rest[0][0]]['start'], done) if rest else len(theirs)
        other, done = theirs[done:end], end
        for (i, heard), j in zip(block, _align([t for _, t in block], [t for _, t in other])):
            if j is None or (other[j][1] != heard and _number(other[j][0]['confidence'])
                             and other[j][0]['confidence'] >= CONFIDENT):
                unsure.add(i)
    return [{**w, 'unsure': True} if i in unsure else w for i, w in enumerate(words)]


def normalise(raw):
    """Stored raw reply -> {language, speakers, turns, words, laughter}. `raw` is
    {'mai': reply, 'scribe': reply or None, 'scribe_error': why it is None}, or the Scribe reply
    alone from before MAI. ValueError when there is no usable Transcript in it; no speech is a
    valid empty result. Without Scribe's half the Transcript has no language, laughter or
    unsure marks, and `scribe_error` says why."""
    if not isinstance(raw, dict) or 'mai' not in raw:
        return _normalise_scribe_only(raw)
    words, laughter, language, error = _mai_words(raw['mai']), [], None, raw.get('scribe_error')
    if not error:
        try:
            scribe_words, laughter = _scribe_words(raw.get('scribe'))
            words = mark_unsure(words, scribe_words)
            language = raw['scribe'].get('language')  # MAI calls some German Clips English
        except ValueError as e:
            error = str(e)
    out = _transcript(join_sentences(words), laughter, language)
    return {**out, 'scribe_error': error} if error else out


def _normalise_scribe_only(raw):
    """A Scribe v3 reply from ElevenLabs' own API, as stored before MAI; a word keeps Scribe's
    `logprob` (its confidence) when the reply has one."""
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
    return _transcript(words, laughter, raw.get('language_code'))


class OpenRouterClient:
    def transcribe(self, model, audio_path, keyterms):
        provider, options = PROVIDERS[model]
        path = Path(audio_path)
        body = {'model': model, 'language': 'de', 'diarize': True, 'response_format': 'verbose_json',
                'timestamp_granularities': ['word'], 'keyterms': keyterms,
                'input_audio': {'data': base64.b64encode(path.read_bytes()).decode(), 'format': path.suffix[1:]},
                'provider': {'only': [provider], 'data_collection': 'deny', 'zdr': True,
                             'options': {provider: options}}}
        resp = requests.post(API_URL, headers={'Authorization': f'Bearer {os.getenv("OPENROUTER_API_KEY", "")}'},
                             json=body, timeout=600)
        if resp.status_code != 200:
            raise RuntimeError(f'OpenRouter HTTP {resp.status_code} for {model}: {resp.text[:200]}')
        return resp.json()


def extract_audio(media_path, out_path):
    """Mono 16 kHz FLAC: MAI rejects some Opus files as malformed."""
    proc = subprocess.run(
        ['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', str(media_path), '-vn', '-ac', '1',
         '-ar', '16000', '-c:a', 'flac', str(out_path)],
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
    provider = 'openrouter'
    model = MAI
    prompt_version = '1'

    def __init__(self, client=None):
        self.client = client or OpenRouterClient()

    def _scribe(self, audio, keyterms, video_id):
        """Scribe's half of the raw reply. A failure here must not cost the Clip its Transcript."""
        for _ in range(SCRIBE_TRIES):
            try:
                reply = self.client.transcribe(SCRIBE, audio, keyterms)
                _scribe_words(reply)
                return {'scribe': reply}
            except (RuntimeError, ValueError, requests.RequestException) as e:
                error = str(e)
        logger.warning(f'No laughter or unsure words for {video_id}, Scribe failed: {error}')
        return {'scribe': None, 'scribe_error': error}

    def run(self, inp):
        keyterms, lore_hash = clip_keyterms(inp.video_id)
        EnrichmentStep.query.filter_by(video_id=inp.video_id, step='scribe').update(
            {'lore_hash': lore_hash or None})
        db.session.commit()
        if has_audio_stream(inp.media_path) is False:
            output = _transcript([], [], None)
            review.scribe_done(inp.video_id, output)
            return {'skipped': 'no audio stream'}, output
        with tempfile.TemporaryDirectory(prefix='scribe-') as tmp:
            audio = Path(tmp) / f'{inp.video_id}.flac'
            extract_audio(inp.media_path, audio)
            raw = {'mai': self.client.transcribe(MAI, audio, keyterms)}
            _mai_words(raw['mai'])  # an unusable reply fails the step before Scribe is asked
            raw.update(self._scribe(audio, keyterms, inp.video_id))
        output = normalise(raw)
        # Speakers exist as soon as the Transcript does, so a confirmed Person carries
        # over a re-run without waiting for `embed` (which only adds the embeddings).
        replace_speakers(inp.video_id, {label: {'spans': [list(s) for s in spans], 'embedding': None}
                                        for label, spans in speaker_spans(output['words']).items()})
        review.scribe_done(inp.video_id, output)  # committed with the step's result
        return raw, output


ADAPTER = ScribeAdapter()
register_step('scribe', prerequisites=(), adapter=ADAPTER)
