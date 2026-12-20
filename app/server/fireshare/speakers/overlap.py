"""Word-span overlap matching, shared by Scribe re-run carry-over and the seed import.

A span is a (start, end) pair in source seconds. `overlap_fraction(spans, other)` is the
share of `spans`' total duration that lies inside `other`; `best_match` picks, among
candidate span sets, the one covering the most of `spans`, if at least `threshold`.
"""

MATCH_THRESHOLD = 0.5


def merge_spans(spans, pad=0.0):
    """Sorted union of spans (touching or overlapping spans merge), each widened by pad
    seconds (start clamped at 0)."""
    out = []
    for start, end in sorted((max(0.0, s - pad), e + pad) for s, e in spans if e > s):
        if out and start <= out[-1][1]:
            out[-1][1] = max(out[-1][1], end)
        else:
            out.append([start, end])
    return [(s, e) for s, e in out]


def speaker_spans(words):
    """{label: merged (start, end) word spans} from the Transcript's words."""
    by = {}
    for w in words:
        by.setdefault(w['speaker'], []).append((w['start'], w['end']))
    return {label: merge_spans(spans) for label, spans in by.items()}


def _subtract(spans, cut):
    """Merged `spans` minus merged `cut`, both sorted and non-overlapping."""
    out = []
    for start, end in spans:
        for c_start, c_end in cut:
            if c_end <= start:
                continue
            if c_start >= end:
                break
            if c_start > start:
                out.append((start, c_start))
            start = max(start, c_end)
            if start >= end:
                break
        if start < end:
            out.append((start, end))
    return out


def voice_spans(words):
    """{label: spans} where only that Speaker talks: each Speaker's merged word spans minus
    every other Speaker's (Crosstalk). A Speaker left with nothing is left out, so no Voice
    Profile learns from two voices at once."""
    spans = speaker_spans(words)
    out = {}
    for label, own in spans.items():
        others = merge_spans([s for other, sp in spans.items() if other != label for s in sp])
        if (clean := _subtract(own, others)):
            out[label] = clean
    return out


def _total(merged):
    return sum(e - s for s, e in merged)


def _intersection(a, b):
    i = j = 0
    total = 0.0
    while i < len(a) and j < len(b):
        lo, hi = max(a[i][0], b[j][0]), min(a[i][1], b[j][1])
        if hi > lo:
            total += hi - lo
        if a[i][1] < b[j][1]:
            i += 1
        else:
            j += 1
    return total


def overlap_fraction(spans, other):
    """Fraction (0..1) of the duration of `spans` that is covered by `other`."""
    a, b = merge_spans(spans), merge_spans(other)
    total = _total(a)
    return _intersection(a, b) / total if total else 0.0


def best_match(spans, candidates, threshold=MATCH_THRESHOLD):
    """Key of the candidate ({key: spans}) covering the largest share of `spans`, or None
    when no candidate reaches `threshold`. Ties go to the first key in sorted order."""
    best, best_frac = None, 0.0
    for key in sorted(candidates):
        frac = overlap_fraction(spans, candidates[key])
        if frac >= threshold and frac > best_frac:
            best, best_frac = key, frac
    return best
