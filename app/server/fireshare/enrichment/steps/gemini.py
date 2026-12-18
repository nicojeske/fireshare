"""gemini: Gemini 3.8 Flash through OpenRouter watches the Clip -> visual section and Key Moment.

Seams: `normalise` (raw OpenRouter reply -> our schema, ValueError when unusable),
`build_prompt`, `transcript_lines`, and `GeminiClient.complete(proxy_path, prompt) -> raw reply`
(the HTTP call; tests swap `ADAPTER.client`). Times are source seconds. Facts only: any score
fields in a reply are dropped.
"""
import base64
import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path

import requests

from ... import db
from ...models import VideoGameLink, VideoInfo
from ...util import get_video_duration
from ..models import EnrichmentStep
from ..providers import Adapter
from ..registry import register_step
from .scribe import group_turns, is_unsure

API_URL = 'https://openrouter.ai/api/v1/chat/completions'
MODEL_ID = 'google/gemini-3.8-flash'

EVENT_TYPES = ('death', 'fail', 'glitch', 'win', 'kill', 'clutch', 'reaction', 'other')
CUE_KINDS = ('laughter', 'scream', 'shout', 'cheer', 'game_sfx_loud')

SCHEMA = """Return only JSON:
{"summary": "2-3 sentences: what happens and why it is notable",
 "visual_summary": "1-2 sentences about what is seen on screen",
 "visual_events": [{"t": seconds, "type": "death|fail|glitch|win|kill|clutch|reaction|other", "desc": "short"}],
 "key_moment": {"setup_start": seconds, "payoff": seconds, "reaction_end": seconds},
 "hud": "what the HUD shows (score, health, timer, names), or 'unreadable'",
 "audio_cues": [{"t": seconds, "kind": "laughter|scream|shout|cheer|game_sfx_loud", "desc": "short"}]}
Times are seconds from clip start. Only report what you can actually see or hear.
Write every text value (summary, visual_summary, desc, hud) in German, even when the players speak English.
Keep the JSON keys and the "type" and "kind" values exactly as listed above (English)."""


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _text(v):
    return v.strip() if isinstance(v, str) else ''


def _parse_json(text):
    try:
        return json.loads(text[text.index('{'):text.rindex('}') + 1])
    except ValueError as e:
        raise ValueError(f'Gemini reply is not JSON: {e}') from e


def normalise(raw):
    """OpenRouter chat-completion reply -> {summary, visual_summary, visual_events, key_moment,
    hud, audio_cues}. ValueError on an empty, unparseable or non-object reply."""
    try:
        content = raw['choices'][0]['message']['content']
    except (KeyError, IndexError, TypeError) as e:
        raise ValueError('Gemini reply has no choices') from e
    if not isinstance(content, str) or not content.strip():
        raise ValueError('Gemini reply is empty')
    data = _parse_json(content)
    summary, visual_summary = _text(data.get('summary')), _text(data.get('visual_summary'))
    if not summary and not visual_summary:
        raise ValueError('Gemini reply has no summary')

    events = []
    for e in data.get('visual_events') or []:
        t = _num(e.get('t')) if isinstance(e, dict) else None
        if t is None:
            continue
        kind = e.get('type') if e.get('type') in EVENT_TYPES else 'other'
        events.append({'t': t, 'type': kind, 'desc': _text(e.get('desc'))})
    cues = []
    for c in data.get('audio_cues') or []:
        t = _num(c.get('t')) if isinstance(c, dict) else None
        if t is None or c.get('kind') not in CUE_KINDS:
            continue
        cues.append({'t': t, 'kind': c['kind'], 'desc': _text(c.get('desc'))})

    key_moment = None
    km = data.get('key_moment')
    if isinstance(km, dict):
        parts = {k: _num(km.get(k)) for k in ('setup_start', 'payoff', 'reaction_end')}
        if all(v is not None for v in parts.values()):
            key_moment = parts
    return {'summary': summary, 'visual_summary': visual_summary,
            'visual_events': sorted(events, key=lambda e: e['t']), 'key_moment': key_moment,
            'hud': _text(data.get('hud')), 'audio_cues': sorted(cues, key=lambda c: c['t'])}


def transcript_lines(transcript):
    """Speaker-labelled lines, one per turn: `[12.3s] speaker_0: text`. Words Scribe was
    unsure about carry `(?)`. A Transcript without words falls back to its turns."""
    transcript = transcript or {}
    if transcript.get('words'):
        turns = group_turns(transcript['words'], lambda w: w['text'] + ('(?)' if is_unsure(w) else ''))
    else:
        turns = transcript.get('turns', [])
    return [f"[{t['start']:.1f}s] {t['speaker']}: {t['text']}" for t in turns]


def transcript_fingerprint(transcript):
    """Fingerprint of what gemini reads of a Transcript (its speaker-labelled lines, so
    naming Speakers or moving a word by a few milliseconds changes nothing). None when
    there is no Transcript."""
    if transcript is None:
        return None
    return hashlib.sha256('\n'.join(transcript_lines(transcript)).encode()).hexdigest()


def rerun_if_transcript_changed(video_id):
    """Stage: at Mark reviewed, send a done gemini step back to pending when the effective
    Transcript differs from the one it last read (its earlier output stays served until the
    new one lands). A step from before fingerprints existed read Scribe's Transcript.
    Pending, running and failed steps are left alone: they read the Transcript as it is when
    they run. The caller commits."""
    from ...corrections.service import effective_transcript
    from ..admin import _reset
    from ..models import DONE
    row = EnrichmentStep.query.filter_by(video_id=video_id, step='gemini', status=DONE).first()
    if row is None:
        return
    read = row.transcript_hash
    if read is None:
        scribe = EnrichmentStep.query.filter_by(video_id=video_id, step='scribe', status=DONE).first()
        read = transcript_fingerprint(scribe.output if scribe else None)
    if transcript_fingerprint(effective_transcript(video_id)) != read:
        _reset(row)


def rerun_if_stale_after_run(video_id):
    """Stage: as a gemini run lands, a Clip that was marked reviewed while it ran (so
    `rerun_if_transcript_changed` left the running row alone) gets one more run when the
    Transcript changed since the run read it. A Clip still awaiting review is left to its
    Mark reviewed."""
    from ...review import REVIEWED
    from ...review.service import get as review_of
    review = review_of(video_id)
    if review is not None and review.state == REVIEWED:
        rerun_if_transcript_changed(video_id)


def build_prompt(title, game, duration, lines, lore):
    head = ('This is a gameplay clip from a German-speaking friend group (voice chat mixed with game audio).\n'
            f'Title: {title or "unknown"}\nGame: {game or "unknown"}\nDuration: {duration:.0f} s\n')
    parts = [head]
    if lore.get('note'):
        parts.append(f'Group background (nicknames, running gags):\n{lore["note"]}\n')
    if lore.get('terms'):
        parts.append('Terms and names that may be heard: ' + ', '.join(lore['terms']) + '\n')
    parts.append('Transcript (speaker labels are anonymous; a word marked (?) was hard to hear and may be '
                 'misheard, so do not build on it alone):\n' + ('\n'.join(lines) if lines else '(no speech)') + '\n')
    parts.append(SCHEMA)
    return '\n'.join(parts)


class GeminiClient:
    def complete(self, proxy_path, prompt):
        b64 = base64.b64encode(Path(proxy_path).read_bytes()).decode()
        body = {'model': MODEL_ID,
                'messages': [{'role': 'user', 'content': [
                    {'type': 'text', 'text': prompt},
                    {'type': 'video_url', 'video_url': {'url': f'data:video/mp4;base64,{b64}'}}]}],
                'response_format': {'type': 'json_object'}, 'temperature': 0.2,
                'provider': {'data_collection': 'deny'}, 'usage': {'include': True}}
        resp = requests.post(API_URL, headers={'Authorization': f'Bearer {os.getenv("OPENROUTER_API_KEY", "")}'},
                             json=body, timeout=600)
        if resp.status_code != 200:
            raise RuntimeError(f'OpenRouter HTTP {resp.status_code}: {resp.text[:200]}')
        return resp.json()


def make_proxy(media_path, out_path):
    """Low-res proxy with sound: 1280 wide, 10 fps, mono AAC."""
    proc = subprocess.run(
        ['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', str(media_path), '-vf', 'scale=1280:-2,fps=10',
         '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-ac', '1', '-c:a', 'aac', '-b:a', '48k',
         '-movflags', '+faststart', str(out_path)],
        capture_output=True, text=True, timeout=1800)
    if proc.returncode != 0:
        raise RuntimeError(f'ffmpeg proxy failed: {proc.stderr[-300:]}')


class GeminiAdapter(Adapter):
    provider = 'openrouter'
    model = MODEL_ID
    prompt_version = '3'  # 2: all text values in German; 3: unsure words marked (?)

    def __init__(self, client=None):
        self.client = client or GeminiClient()

    def run(self, inp):
        from ...corrections.service import effective_transcript
        from ...group_lore import get_group_lore
        lore = get_group_lore()
        EnrichmentStep.query.filter_by(video_id=inp.video_id, step='gemini').update(
            {'lore_hash': lore['hash'] or None})
        db.session.commit()
        info = VideoInfo.query.filter_by(video_id=inp.video_id).first()
        link = VideoGameLink.query.filter_by(video_id=inp.video_id).first()
        game = link.game.name if link and link.game else None
        duration = get_video_duration(inp.media_path) or 0
        transcript = effective_transcript(inp.video_id)
        lines = transcript_lines(transcript)
        prompt = build_prompt(info.title if info else None, game, duration, lines, lore)
        with tempfile.TemporaryDirectory(prefix='gemini-') as tmp:
            proxy = Path(tmp) / f'{inp.video_id}.mp4'
            make_proxy(inp.media_path, proxy)
            raw = self.client.complete(proxy, prompt)
        output = normalise(raw)
        # staged: committed with the result, dropped if the step fails
        EnrichmentStep.query.filter_by(video_id=inp.video_id, step='gemini').update(
            {'transcript_hash': transcript_fingerprint(transcript)})
        return raw, output


ADAPTER = GeminiAdapter()
register_step('gemini', prerequisites=('scribe',), adapter=ADAPTER, waits_for_review=True,
              after_done=rerun_if_stale_after_run)
