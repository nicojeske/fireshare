#!/usr/bin/env python3
"""A/B test Scribe v3 settings and other transcription models on a handful of clips, scored
against hand-corrected references.

Standalone (needs only `requests` and `ffmpeg`), so it runs on any machine with the clip
files. The baseline variant mirrors the production request in
app/server/fireshare/enrichment/steps/scribe.py; keep the two in step.

Workflow:
  1. Copy ~10 clips into a folder (pick hard ones: loud games, crosstalk, names, English slang).
  2. python3 scribe_ab.py manifest CLIP_DIR > ab/manifest.json
     Fill in per clip: game, people (tagged persons), num_speakers (people who actually talk).
     Fill in the top level: all_people (every person tag) and lore_terms (Group Lore terms),
     so the baseline sends the same keyterms production does.
  3. ELEVENLABS_API_KEY=... python3 scribe_ab.py run ab/manifest.json ab/
     Calls Scribe once per clip and variant; replies are cached, so re-runs only fill gaps.
  4. python3 scribe_ab.py refs ab/
     Writes ab/refs/<clip>.txt seeded from the baseline. Listen to each clip and correct the
     text to what was really said. Delete words nobody said, add missed ones. Speaker labels
     and line breaks do not matter for scoring.
     Or use the web UI instead: python3 scribe_ab.py serve ab/  (http://localhost:8777)
  5. python3 scribe_ab.py score ab/
     Word error rate per variant (lower is better), keyterms Scribe heard that the reference
     does not contain (hallucinated names/lore), and speaker-count error.

Other models (`mai25`, `nemotron`, and Scribe itself as `scribe_or`) go through OpenRouter and need OPENROUTER_API_KEY. Replies
vary between identical requests, so compare models over repeats: `run ... --variants
scribe_or,mai25,nemotron --repeat 3`, then `compare ab/`.
References seeded from one model favour it. To decide between two close runs, use
`blind ab/ RUN_A RUN_B` and judge the differing spots by ear at /blind in `serve`.

Seeding the references from the baseline biases them slightly towards it, so a variant has
to clearly beat the baseline to count as better.
"""
import argparse
import base64
import json
import os
import re
import subprocess
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

API = 'https://api.elevenlabs.io/v1'
MODEL_ID = 'scribe_v3'
OPENROUTER_API = 'https://openrouter.ai/api/v1/audio/transcriptions'
MEDIA_EXT = {'.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v', '.m4a', '.mka', '.aac'}

# Same rules as production (scribe.py): limits from the ElevenLabs keyterms reference.
MAX_KEYTERMS, MAX_KEYTERM_CHARS, MAX_KEYTERM_WORDS = 1000, 50, 5
_FORBIDDEN = re.compile(r'[<>{}\[\]\\]')

# Audio formats. `opus32` is what production sends today.
AUDIO = {
    'opus32': ('ogg', ['-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '32k']),
    'orig': ('m4a', ['-map', '0:a:0', '-c:a', 'copy']),            # the clip's AAC track, untouched
    'flac16': ('flac', ['-ac', '1', '-ar', '16000', '-c:a', 'flac']),  # lossless mono 16 kHz
}

# name -> (audio, keyterm set, extra form fields). keyterm sets: all = production, slim =
# game + people tagged on the clip, none.
VARIANTS = {
    'baseline': ('opus32', 'all', {}),
    'orig_audio': ('orig', 'all', {}),
    'flac_audio': ('flac16', 'all', {}),
    'orig_slim_kt': ('orig', 'slim', {}),
    'orig_no_kt': ('orig', 'none', {}),
    # Production plus one change each. baseline_rerun repeats production unchanged, so the
    # gap between it and baseline is the run-to-run noise.
    'baseline_rerun': ('opus32', 'all', {}),
    'baseline_spk': ('opus32', 'all', {'num_speakers': 'clip'}),
    'isolated': ('isolated', 'all', {}),  # ElevenLabs voice isolation first (extra cost)
}
DEFAULT_VARIANTS = [v for v in VARIANTS if v != 'isolated']

# Models through OpenRouter: name -> (model, the one provider that may serve it, its options).
# Nemotron is pinned to Morph, the only provider there that returns Speakers. They get
# production's audio and keyterms.
OPENROUTER = {
    'mai25': ('microsoft/mai-transcribe-2.5', 'azure', {'profanityFilterMode': 'None'}),
    'nemotron': ('nvidia/nemotron-3.5-transcribe', 'morph', {}),
    # Production's model without an ElevenLabs key.
    'scribe_or': ('elevenlabs/scribe-v3', 'elevenlabs',
                  {'secondary_language_codes': ['en'], 'tag_audio_events': True}),
}
VARIANTS.update({v: ('opus32', 'all', {}) for v in OPENROUTER})
VARIANTS['mai25'] = ('flac16', 'all', {})  # Azure rejects some of our Opus files as malformed


def keyterms(terms):
    """Production's assemble_keyterms: unusable terms dropped, case-insensitive dedupe, capped."""
    out, seen = [], set()
    for raw in terms:
        term = ' '.join((raw or '').split())
        if (not term or len(term) > MAX_KEYTERM_CHARS or len(term.split()) > MAX_KEYTERM_WORDS
                or _FORBIDDEN.search(term) or term.lower() in seen):
            continue
        seen.add(term.lower())
        out.append(term)
    return out[:MAX_KEYTERMS]


def clip_keyterms(manifest, clip, kind):
    if kind == 'all':
        return keyterms([clip.get('game'), *manifest.get('all_people', []), *manifest.get('lore_terms', [])])
    if kind == 'slim':
        return keyterms([clip.get('game'), *clip.get('people', []), *clip.get('extra_terms', [])])
    return []


def ffmpeg(src, dst, args):
    proc = subprocess.run(['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', str(src), '-vn', *args, str(dst)],
                          capture_output=True, text=True, timeout=600)
    if proc.returncode != 0:
        sys.exit(f'ffmpeg failed for {src}: {proc.stderr[-300:]}')


def api_key(name='ELEVENLABS_API_KEY'):
    key = os.getenv(name)
    if not key:
        sys.exit(f'Set {name}')
    return key


def audio_file(clip, kind, out):
    """The clip's audio in format `kind`, cached under out/audio/."""
    if kind == 'isolated':
        src = audio_file(clip, 'orig', out)
        dst = out / 'audio' / f"{clip['id']}.isolated.mp3"
        if not dst.exists():
            with open(src, 'rb') as f:
                resp = requests.post(f'{API}/audio-isolation', headers={'xi-api-key': api_key()},
                                     files={'audio': (src.name, f)}, timeout=600)
            if resp.status_code != 200:
                sys.exit(f"audio-isolation HTTP {resp.status_code} for {clip['id']}: {resp.text[:200]}")
            dst.write_bytes(resp.content)
        return dst
    ext, args = AUDIO[kind]
    dst = out / 'audio' / f"{clip['id']}.{kind}.{ext}"
    if not dst.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        ffmpeg(clip['file'], dst, args)
    return dst


def transcribe(path, terms, extra):
    """Production's form (scribe.py ScribeClient), plus the variant's extra fields."""
    form = [('model_id', MODEL_ID), ('language_code', 'de'), ('secondary_language_codes', 'en'),
            ('diarize', 'true'), ('tag_audio_events', 'true'), ('timestamps_granularity', 'word')]
    form += [('keyterms', t) for t in terms]
    form += [(k, str(v)) for k, v in extra.items()]
    with open(path, 'rb') as f:
        resp = requests.post(f'{API}/speech-to-text', headers={'xi-api-key': api_key()},
                             data=form, files={'file': (path.name, f)}, timeout=600)
    if resp.status_code != 200:
        raise RuntimeError(f'Scribe HTTP {resp.status_code}: {resp.text[:200]}')
    return resp.json()


def from_openrouter(raw):
    """OpenRouter verbose_json -> Scribe's shape, so scoring and the web UI read both."""
    out = []
    for w in raw.get('words') or []:
        spk, text = w.get('speaker'), w.get('word') or ''
        event = re.fullmatch(r'[\[(].*[\])]', text.strip())  # "[lacht]" is not speech
        out.append({'type': 'audio_event' if event else 'word', 'text': text, 'start': w.get('start'), 'end': w.get('end'),
                    'speaker_id': None if spk is None else f'speaker_{spk}'})
    return {'text': raw.get('text', ''), 'words': out, '_raw': raw}


def transcribe_openrouter(path, terms, variant):
    model, provider, options = OPENROUTER[variant]
    body = {'model': model, 'language': 'de', 'diarize': True, 'response_format': 'verbose_json',
            'timestamp_granularities': ['word'], 'keyterms': terms,
            'input_audio': {'data': base64.b64encode(path.read_bytes()).decode(), 'format': path.suffix[1:]},
            'provider': {'only': [provider], 'data_collection': 'deny',
                         **({'options': {provider: options}} if options else {})}}
    resp = requests.post(OPENROUTER_API, json=body, timeout=600,
                         headers={'Authorization': f"Bearer {api_key('OPENROUTER_API_KEY')}"})
    if resp.status_code != 200:
        raise RuntimeError(f'OpenRouter HTTP {resp.status_code}: {resp.text[:300]}')
    raw = resp.json()
    if raw.get('text', '').strip() and not raw.get('words'):
        raise RuntimeError('OpenRouter reply has text but no words')
    return from_openrouter(raw)


def words(raw):
    return [w for w in raw.get('words', []) if w.get('type') in (None, 'word') and isinstance(w.get('text'), str)]


def turns_text(raw):
    """Readable transcript: one line per speaker turn."""
    lines, cur, buf = [], None, []
    for w in words(raw):
        spk = w.get('speaker_id') or '?'
        if spk != cur and buf:
            lines.append(f'{cur}: ' + ' '.join(buf))
            buf = []
        cur = spk
        buf.append(w['text'].strip())
    if buf:
        lines.append(f'{cur}: ' + ' '.join(buf))
    return '\n'.join(lines) + '\n'


def tokens(text):
    """Lowercased word tokens; speaker prefixes ("speaker_0:") and punctuation dropped."""
    text = re.sub(r'^\s*[\w?-]+:\s', ' ', text, flags=re.M)
    text = re.sub(r'\bspeaker_\w+:?', ' ', text)  # stray labels left mid-line while editing
    return re.findall(r"[\w']+", text.lower())


def edit_distance(ref, hyp):
    prev = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        cur = [i]
        for j, h in enumerate(hyp, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r != h)))
        prev = cur
    return prev[-1]


def edit_ops(ref, hyp):
    """(wrong, dropped, invented) word counts of one minimal alignment."""
    prev = [(j, 0, 0, j) for j in range(len(hyp) + 1)]
    for i, r in enumerate(ref, 1):
        cur = [(i, 0, i, 0)]
        for j, h in enumerate(hyp, 1):
            d, u, l = prev[j - 1], prev[j], cur[j - 1]
            cur.append(min((d[0] + (r != h), d[1] + (r != h), d[2], d[3]),
                           (u[0] + 1, u[1], u[2] + 1, u[3]),
                           (l[0] + 1, l[1], l[2], l[3] + 1)))
        prev = cur
    return prev[-1][1:]


# Spoken short forms the models write in different ways; not recognition errors.
SPOKEN = {'is': 'ist', 'nich': 'nicht', 'nix': 'nichts', "'n": 'ein', 'n': 'ein', "'ne": 'eine', 'ne': 'eine',
          "'nen": 'einen', 'nen': 'einen', 'grade': 'gerade', 'zwo': 'zwei', 'ok': 'okay', "'s": 'es',
          'wollt': 'wollte', 'hab': 'habe', 'ey': 'hey'}


def norm_tokens(text, spelling):
    """tokens() with spoken short forms, stretched letters ("ahhh") and `spelling` unified."""
    out = []
    for t in tokens(text):
        t = re.sub(r'(.)\1{2,}', r'\1', t)
        t = SPOKEN.get(t, t.strip("'"))
        t = spelling.get(t, t)
        if t:
            out.append(t)
    return out


def utterances(ws, gap=0.8):
    """Words grouped sentence by sentence, each Speaker's sentence kept whole. Under Crosstalk
    the raw lists interleave Speakers word by word, which would score as errors."""
    utts, last = [], {}
    for w in sorted(ws, key=lambda w: w.get('start') or 0):
        spk, start = w.get('speaker_id'), w.get('start') or 0
        cur = last.get(spk)
        if cur is None or start - cur['end'] > gap or re.search(r'[.!?]$', cur['words'][-1]['text'].strip()):
            cur = last[spk] = {'start': start, 'words': []}
            utts.append(cur)
        cur['words'].append(w)
        cur['end'] = w.get('end') or start
    return [u['words'] for u in sorted(utts, key=lambda u: u['start'])]


def utterance_words(ws):
    return [w for u in utterances(ws) for w in u]


def utterance_text(ws):
    return ' '.join(w['text'] for w in utterance_words(ws))


def collapse_loops(toks, keep=3):
    """Cut a token repeated more than `keep` times in a row down to `keep` (the "ha, ha" loop)."""
    out = []
    for t in toks:
        if out[-keep:] != [t] * keep:
            out.append(t)
    return out


def phantom_keyterms(terms, ref_text, hyp_text):
    """Keyterms in the hypothesis that the reference does not contain."""
    ref, hyp = ' '.join(tokens(ref_text)), ' '.join(tokens(hyp_text))
    out = []
    for t in terms:
        pat = r'\b' + re.escape(' '.join(tokens(t))) + r'\b'
        if tokens(t) and re.search(pat, hyp) and not re.search(pat, ref):
            out.append(t)
    return out


# ---------------------------------------------------------------- commands

def cmd_manifest(a):
    clips = [{'id': p.stem, 'file': str(p.resolve()), 'game': '', 'people': [], 'num_speakers': None}
             for p in sorted(Path(a.clip_dir).iterdir()) if p.suffix.lower() in MEDIA_EXT]
    json.dump({'all_people': [], 'lore_terms': [], 'clips': clips}, sys.stdout, indent=2, ensure_ascii=False)
    print()


def load(path):
    return json.loads(Path(path).read_text())


def cmd_run(a):
    manifest, out = load(a.manifest), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False))
    variants = a.variants.split(',') if a.variants else DEFAULT_VARIANTS
    for v in variants:
        if v not in VARIANTS:
            sys.exit(f'Unknown variant {v}; known: {", ".join(VARIANTS)}')
    runs = [(v, v) for v in variants] if not a.repeat else [
        (f'{v}_r{i}', v) for i in range(1, a.repeat + 1) for v in variants]
    jobs = []
    for clip in manifest['clips']:
        for v, name in runs:
            kind, kt, extra = VARIANTS[name]
            raw_path = out / 'raw' / v / f"{clip['id']}.json"
            if raw_path.exists():
                continue
            if any(val == 'clip' and not clip.get(k) for k, val in extra.items()):
                print(f"{clip['id']} / {v}: skipped, set {', '.join(extra)} for this clip first")
                continue
            extra = {k: clip[k] if val == 'clip' else val for k, val in extra.items()}
            # Audio is made here, one at a time: repeats share the cached file.
            jobs.append((clip, v, name, audio_file(clip, kind, out), clip_keyterms(manifest, clip, kt), extra, raw_path))

    def one(job):
        clip, v, name, audio, terms, extra, raw_path = job
        try:
            raw = (transcribe_openrouter(audio, terms, name) if name in OPENROUTER
                   else transcribe(audio, terms, extra))
        except (RuntimeError, requests.RequestException) as e:
            print(f"{clip['id']} / {v}: failed: {e}", file=sys.stderr)
            return
        raw['_ab'] = {'keyterms': terms, 'extra': extra}
        raw_path.parent.mkdir(parents=True, exist_ok=True)
        raw_path.write_text(json.dumps(raw, ensure_ascii=False))
        txt = out / 'transcripts' / v / f"{clip['id']}.txt"
        txt.parent.mkdir(parents=True, exist_ok=True)
        txt.write_text(turns_text(raw))
        print(f"{clip['id']} / {v}: {len(terms)} keyterms {extra or ''}", flush=True)

    with ThreadPoolExecutor(a.jobs) as pool:
        list(pool.map(one, jobs))


def cmd_refs(a):
    out = Path(a.out)
    refs = out / 'refs'
    refs.mkdir(exist_ok=True)
    for src in sorted((out / 'transcripts' / a.seed).glob('*.txt')):
        dst = refs / src.name
        if not dst.exists():
            dst.write_text(src.read_text())
            print(f'wrote {dst}')
    print('Now correct each file by ear. Clips with no ref file are left out of scoring.')


def scores(out):
    """Per variant: WER over clips with a reference, phantom keyterms, speaker-count error,
    mean rating. Sorted best WER first."""
    manifest = load(out / 'manifest.json')
    clips = {c['id']: c for c in manifest['clips']}
    refs = {p.stem: p.read_text() for p in (out / 'refs').glob('*.txt') if tokens(p.read_text())}
    ratings = load(out / 'ratings.json') if (out / 'ratings.json').exists() else {}
    rows = []
    for vdir in sorted((out / 'raw').iterdir()) if (out / 'raw').exists() else []:
        errs = n = spk_err = spk_n = 0
        phantoms, per_clip = [], {}
        for cid, ref in sorted(refs.items()):
            raw_path = vdir / f'{cid}.json'
            if not raw_path.exists():
                continue
            raw = json.loads(raw_path.read_text())
            hyp = ' '.join(w['text'] for w in words(raw))
            r = tokens(ref)
            e = edit_distance(r, tokens(hyp))
            errs, n = errs + e, n + len(r)
            per_clip[cid] = e / len(r)
            all_terms = clip_keyterms(manifest, clips.get(cid, {}), 'all')
            phantoms += [f'{cid[:8]}:{t}' for t in phantom_keyterms(all_terms, ref, hyp)]
            want = clips.get(cid, {}).get('num_speakers')
            if want:
                got = len({w.get('speaker_id') for w in words(raw)})
                spk_err, spk_n = spk_err + abs(got - want), spk_n + 1
        stars = [r['stars'] for c in ratings.values() for v, r in c.items() if v == vdir.name and r.get('stars')]
        rows.append({'variant': vdir.name, 'wer': errs / n if n else None, 'clips': len(per_clip),
                     'phantoms': phantoms, 'speaker_error': spk_err / spk_n if spk_n else None,
                     'rating': sum(stars) / len(stars) if stars else None, 'ratings': len(stars),
                     'per_clip': per_clip})
    rows.sort(key=lambda r: (r['wer'] is None, r['wer'] or 0))
    return rows


def cmd_score(a):
    rows = scores(Path(a.out))
    if not any(r['clips'] for r in rows):
        sys.exit('No references in refs/; correct some first (or use `serve`).')
    fmt = lambda v, f: '-' if v is None else format(v, f)
    print(f"{'variant':<20} {'WER':>6} {'phantom kt':>10} {'spk err':>8} {'rating':>7}")
    for r in rows:
        print(f"{r['variant']:<20} {fmt(r['wer'], '.1%'):>6} {len(r['phantoms']):>10} "
              f"{fmt(r['speaker_error'], '.1f'):>8} {fmt(r['rating'], '.1f'):>7}")
    if a.verbose:
        for r in rows:
            print(f"\n{r['variant']}: " + ' '.join(f'{c[:8]}={w:.0%}' for c, w in r['per_clip'].items()))
            if r['phantoms']:
                print('  phantom keyterms: ' + ', '.join(r['phantoms']))


def cmd_compare(a):
    """Repeated runs side by side, scored so that models are comparable: spoken short forms
    unified, Speakers' sentences kept whole, repetition loops collapsed. `any order` ignores
    word order inside a clip, so it is the part of the WER that Crosstalk ordering cannot cause."""
    out = Path(a.out)
    # Optional ab/spelling.json: {"variant": "form"} for names and words spelled several ways.
    spelling = load(out / 'spelling.json') if (out / 'spelling.json').exists() else {}
    norm = lambda text: collapse_loops(norm_tokens(text, spelling))
    refs = {p.stem: norm(p.read_text()) for p in sorted((out / 'refs').glob('*.txt'))}
    refs = {c: t for c, t in refs.items() if t}
    want = {c['id']: c.get('num_speakers') for c in load(out / 'manifest.json')['clips']}
    groups = {}
    for vdir in sorted((out / 'raw').glob('*_r[0-9]*')):
        if all((vdir / f'{c}.json').exists() for c in refs):
            groups.setdefault(re.sub(r'_r\d+$', '', vdir.name), []).append(vdir)
        else:
            print(f'{vdir.name}: skipped, clips missing')
    if not groups:
        sys.exit('No complete repeated runs; use `run --repeat N` first.')
    total = sum(map(len, refs.values()))
    mean = lambda xs: sum(xs) / len(xs)
    print(f'{len(refs)} clips, {total} reference words\n')
    print(f"{'model':<12} {'runs':>4} {'WER':>6} {'min-max':>13} {'any order':>9} "
          f"{'wrong':>6} {'dropped':>7} {'invented':>8} {'loops':>5} {'spk err':>7}")
    per_clip, bags = {}, {}
    for name, dirs in groups.items():
        wer, bag, ops, spk, loops = [], [], [], [], 0
        for d in dirs:
            run_ops, bag_err = [0, 0, 0], 0
            for cid, ref in refs.items():
                ws = words(json.loads((d / f'{cid}.json').read_text()))
                full = norm_tokens(utterance_text(ws), spelling)
                hyp = collapse_loops(full)
                loops += len(full) - len(hyp) > 20
                o = edit_ops(ref, hyp)
                run_ops = [x + y for x, y in zip(run_ops, o)]
                h, rf = Counter(hyp), Counter(ref)
                bag_err += max((h - rf).total(), (rf - h).total())
                bags.setdefault(cid, {}).setdefault(name, []).append(h)
                per_clip.setdefault(cid, {}).setdefault(name, []).append(sum(o) / len(ref))
                if want.get(cid):
                    spk.append(abs(len({w.get('speaker_id') for w in ws}) - want[cid]))
            wer.append(sum(run_ops) / total)
            bag.append(bag_err / total)
            ops.append(run_ops)
        wrong, dropped, invented = (mean(col) for col in zip(*ops))
        print(f"{name:<12} {len(wer):>4} {mean(wer):>6.1%} {min(wer):>6.1%}-{max(wer):<6.1%} {mean(bag):>9.1%} "
              f"{wrong:>6.1f} {dropped:>7.1f} {invented:>8.1f} {loops:>5} "
              f"{format(mean(spk), '.2f') if spk else '-':>7}")
    print('\nMean WER per clip')
    print(f"{'clip':<10}" + ''.join(f'{n:>12}' for n in groups))
    for cid, by in per_clip.items():
        print(f'{cid[:8]:<10}' + ''.join(f'{mean(by[n]):>12.0%}' for n in groups))

    # Words the reference lacks although two different models hear them in every run: likely
    # real speech the reference missed. All Scribe variants count as one model.
    family = lambda n: n if n in ('mai25', 'nemotron') else 'scribe'
    print('\nWords the reference lacks but two models hear in every run')
    gap = 0
    for cid, by in bags.items():
        steady = {}
        for n, runs in by.items():
            m = runs[0]
            for x in runs[1:]:
                m = m & x
            steady[family(n)] = steady.get(family(n), Counter()) | m
        extra = [c - Counter(refs[cid]) for c in steady.values()]
        agreed = Counter()
        for i, x in enumerate(extra):
            for y in extra[i + 1:]:
                agreed |= x & y
        gap += agreed.total()
        if agreed:
            print(f'{cid[:8]}: ' + ', '.join(f'{t}×{n}' if n > 1 else t for t, n in agreed.most_common()))
    print(f'total {gap}')


def cmd_serve(a):
    from serve import serve
    serve(Path(a.out), a.port)


def cmd_blind(a):
    from blind import build
    found = build(Path(a.out), a.a, a.b)
    clips = sum(s.get('kind') == 'lines' for s in found)
    print(f'{len(found) - clips} spots differ in {clips} clips. Now: serve {a.out}, then open http://localhost:8777/blind')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('manifest', help='skeleton manifest for a folder of clips')
    s.add_argument('clip_dir')
    s.set_defaults(fn=cmd_manifest)
    s = sub.add_parser('run', help='transcribe every clip with every variant (cached)')
    s.add_argument('manifest')
    s.add_argument('out')
    s.add_argument('--variants', help=f'comma list; default {",".join(DEFAULT_VARIANTS)}; '
                                      f'opt-in: isolated')
    s.add_argument('--repeat', type=int, help='run each variant N times, cached as <variant>_r1..rN')
    s.add_argument('--jobs', type=int, default=4, help='requests in flight at once (default 4)')
    s.set_defaults(fn=cmd_run)
    s = sub.add_parser('refs', help='seed hand-correctable references')
    s.add_argument('out')
    s.add_argument('--seed', default='baseline', help='variant to seed from (default baseline)')
    s.set_defaults(fn=cmd_refs)
    s = sub.add_parser('score', help='WER, phantom keyterms and speaker-count error per variant')
    s.add_argument('out')
    s.add_argument('-v', '--verbose', action='store_true', help='per-clip WER and phantom keyterms')
    s.set_defaults(fn=cmd_score)
    s = sub.add_parser('compare', help='repeated runs: mean WER, wrong/dropped/invented words')
    s.add_argument('out')
    s.set_defaults(fn=cmd_compare)
    s = sub.add_parser('blind', help='prepare a blind check of two runs, judged at /blind in `serve`')
    s.add_argument('out')
    s.add_argument('a', help='run name under raw/, e.g. scribe_or_r1')
    s.add_argument('b')
    s.set_defaults(fn=cmd_blind)
    s = sub.add_parser('serve', help='local web UI to correct references and rate variants')
    s.add_argument('out')
    s.add_argument('--port', type=int, default=8777)
    s.set_defaults(fn=cmd_serve)
    a = p.parse_args()
    a.fn(a)


if __name__ == '__main__':
    main()
