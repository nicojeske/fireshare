"""Blind check of two runs, judged by ear: the words at every spot where they differ, then per
clip who said what.

`build` freezes the spots, and which run is shown on which side, into ab/blind.json. The page
never receives the run names, and the result is only given once every spot is judged.
"""
import json
import random
import re
from difflib import SequenceMatcher
from math import comb

import scribe_ab as ab

PICKS = ('left', 'right', 'both', 'neither', 'unsure')
CONTEXT = 5  # words shown around a spot
PAD = 0.6  # seconds played around it
LINE_GAP = 2.0  # like TURN_GAP_S in production's scribe.py


def _tokens(ws, spelling):
    """[(normalised token, index of its word)]"""
    return [(t, i) for i, w in enumerate(ws) for t in ab.norm_tokens(w['text'], spelling)]


def _differences(a, b):
    """Differing token ranges; ranges with at most one common token between them are merged."""
    out = []
    ops = SequenceMatcher(None, [t for t, _ in a], [t for t, _ in b], autojunk=False).get_opcodes()
    for op, i1, i2, j1, j2 in ops:
        if op == 'equal':
            continue
        if out and i1 - out[-1][1] <= 1 and j1 - out[-1][3] <= 1:
            out[-1][1], out[-1][3] = i2, j2
        else:
            out.append([i1, i2, j1, j2])
    return out


def _show(ws):
    return ' '.join(w['text'].strip().strip('.,!?…-–"„“') for w in ws).strip()


def _span(ws, toks, lo, hi):
    """The words behind tokens lo..hi, as (first word, one past the last)."""
    if lo == hi:
        at = toks[lo][1] if lo < len(toks) else len(ws)
        return at, at
    return toks[lo][1], toks[hi - 1][1] + 1


def spots(clip_id, wa, wb, spelling):
    a, b = _tokens(wa, spelling), _tokens(wb, spelling)
    for n, (i1, i2, j1, j2) in enumerate(_differences(a, b)):
        (a1, a2), (b1, b2) = _span(wa, a, i1, i2), _span(wb, b, j1, j2)
        said = wa[a1:a2] + wb[b1:b2]
        start, end = min(w['start'] for w in said), max(w['end'] for w in said)
        yield {'id': f'{clip_id[:8]}-{n}', 'clip': clip_id,
               'start': round(max(start - PAD, 0), 2), 'end': round(end + PAD, 2),
               'before': _show(wa[max(a1 - CONTEXT, 0):a1]), 'after': _show(wa[a2:a2 + CONTEXT]),
               'a': _show(wa[a1:a2]), 'b': _show(wb[b1:b2])}


def lines(ws):
    """[{speaker, start, end, text}]: each Speaker's sentences whole, also under Crosstalk, and
    Speakers numbered in order of appearance so the numbering does not give a run away."""
    out, numbers = [], {}
    for utt in ab.utterances(ws):
        spk = numbers.setdefault(utt[0].get('speaker_id'), len(numbers) + 1)
        # Each model marks broken-off words its own way ("--", "..."); drop that.
        text = ' '.join(t for w in utt if (t := re.sub(r'(-+|–|…|\.{2,})$', '', w['text'].strip())))
        last = out[-1] if out else None
        if last and last['speaker'] == spk and utt[0]['start'] - last['end'] <= LINE_GAP:
            last['text'] += ' ' + text
            last['end'] = max(last['end'], utt[-1]['end'])
        else:
            out.append({'speaker': spk, 'start': utt[0]['start'], 'end': utt[-1]['end'], 'text': text})
    return out


def build(out, a, b):
    path = out / 'blind.json'
    if path.exists():
        raise SystemExit(f'{path} exists; move it away to start a new check.')
    spelling = ab.load(out / 'spelling.json') if (out / 'spelling.json').exists() else {}
    manifest, found = ab.load(out / 'manifest.json'), []
    for clip in manifest['clips']:
        raw = [ab.words(ab.load(out / 'raw' / v / f"{clip['id']}.json")) for v in (a, b)]
        found += spots(clip['id'], *map(ab.utterance_words, raw), spelling)
        la, lb = map(lines, raw)
        found.append({'id': f"{clip['id'][:8]}-lines", 'clip': clip['id'], 'kind': 'lines', 'start': 0,
                      'end': max((x['end'] for x in la + lb), default=0) + PAD, 'a': la, 'b': lb})
    for s in found:
        s['a_side'] = random.choice(('left', 'right'))
    path.write_text(json.dumps({'a': a, 'b': b, 'spots': found, 'picks': {}}, indent=1, ensure_ascii=False))
    return found


def state(out):
    """What the page may see: no run names, no side assignment."""
    data = ab.load(out / 'blind.json')
    titles = {c['id']: c.get('title') or c['id'][:8] for c in ab.load(out / 'manifest.json')['clips']}
    view = []
    for s in data['spots']:
        left, right = (s['a'], s['b']) if s['a_side'] == 'left' else (s['b'], s['a'])
        view.append({k: s[k] for k in ('id', 'clip', 'kind', 'start', 'end', 'before', 'after') if k in s}
                    | {'title': titles[s['clip']], 'left': left, 'right': right})
    return {'spots': view, 'picks': data['picks']}


def pick(out, spot_id, answer):
    data = ab.load(out / 'blind.json')
    if answer.get('pick') not in PICKS or spot_id not in {s['id'] for s in data['spots']}:
        raise ValueError('unknown spot or pick')
    data['picks'][spot_id] = {'pick': answer['pick'], 'heard': str(answer.get('heard') or '').strip()}
    tmp = out / 'blind.json.tmp'
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False))
    tmp.replace(out / 'blind.json')


def result(out):
    data = ab.load(out / 'blind.json')
    left = len(data['spots']) - len(data['picks'])
    if left:
        return {'left': left}
    tally, speakers = (dict.fromkeys(('a', 'b', 'both', 'neither', 'unsure'), 0) for _ in range(2))
    by_clip = {}
    for s in data['spots']:
        p = data['picks'][s['id']]['pick']
        key = ('a' if p == s['a_side'] else 'b') if p in ('left', 'right') else p
        if s.get('kind') == 'lines':
            speakers[key] += 1
            continue
        tally[key] += 1
        by_clip.setdefault(s['clip'][:8], {'a': 0, 'b': 0})
        if key in ('a', 'b'):
            by_clip[s['clip'][:8]][key] += 1
    n, k = tally['a'] + tally['b'], max(tally['a'], tally['b'])
    # Two-sided sign test: how often a coin flip would be at least this lopsided.
    chance = min(1, 2 * sum(comb(n, i) for i in range(k, n + 1)) / 2 ** n) if n else 1
    return {'left': 0, 'names': {'a': data['a'], 'b': data['b']}, 'tally': tally, 'speakers': speakers, 'by_clip': by_clip,
            'chance': chance}
