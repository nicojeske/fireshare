"""Clip Context builders for the enrichment-backed sections."""
from ..clock import iso
from .models import DONE, FAILED, EnrichmentStep


def steps_section(video):
    from .admin import is_stale
    return {r.step: {'status': r.status, 'stale': is_stale(r), 'provider': r.provider, 'model': r.model,
                     'prompt_version': r.prompt_version, 'lore_hash': r.lore_hash,
                     'transcript_hash': r.transcript_hash,
                     'finished_at': iso(r.finished_at),
                     'error': r.last_error if r.status == FAILED else None,
                     'warning': _warning(r)}
            for r in EnrichmentStep.query.filter_by(video_id=video.video_id)}


def _warning(row):
    """What a done step had to leave out, or None."""
    if row.step == 'scribe' and row.status == DONE and (row.output or {}).get('scribe_error'):
        return f"No laughter and no unsure words: {row.output['scribe_error']}"
    return None


def transcript_section(video):
    """The effective Transcript (the Correction if there is one, else the transcribed one); each Speaker
    is confirmed, suggested or anonymous. A word the transcription was unsure about, and nobody has
    touched since, carries `unsure: true`. `correction` is the Correction's
    {id, revision, created_at, saved_by, saved_at}, or None."""
    from ..corrections.service import effective_transcript, get, meta
    from ..speakers.service import speaker_views
    from .steps.scribe import is_unsure
    # Read first and kept: the session then hands the same row to the reads below, so the
    # words never come with the revision of a save made in between.
    correction = get(video.video_id)
    out = effective_transcript(video.video_id)
    if out is None:
        return {}
    return {'language': out.get('language'),
            'speakers': speaker_views(video, out['speakers']),
            'turns': out['turns'],
            'words': [{**w, 'unsure': True} if is_unsure(w) else w for w in out['words']],
            'correction': meta(correction)}


def visual_section(video):
    """Summary, visual summary, events, HUD and Key Moment from the gemini step. Its earlier
    output is served while a re-run is pending or running."""
    row = EnrichmentStep.query.filter_by(video_id=video.video_id, step='gemini').first()
    out = (row.output or {}) if row else {}  # kept while a re-run is pending or running
    if 'summary' not in out:
        return {}
    return {k: out.get(k) for k in ('summary', 'visual_summary', 'visual_events', 'key_moment', 'hud')}


def audio_cues_section(video):
    """Time-coded cues from every done step that yields some, tagged by source."""
    cues = []
    for r in EnrichmentStep.query.filter_by(video_id=video.video_id):
        if r.status != DONE and not (r.step == 'gemini' and r.output):  # gemini keeps serving during a re-run
            continue
        if r.step == 'ebur128':
            cues += [{'t': j['t'], 'source': 'ebur128', 'kind': 'loudness_jump',
                      'direction': j['direction'], 'delta_lu': j['delta_lu']}
                     for j in (r.output or {}).get('jumps', [])]
        elif r.step == 'scribe':
            cues += [{'t': e['start'], 'end': e['end'], 'source': 'scribe', 'kind': 'laughter'}
                     for e in (r.output or {}).get('laughter', [])]
        elif r.step == 'gemini':
            cues += [{'t': c['t'], 'source': 'gemini', 'kind': c['kind'], 'desc': c.get('desc', '')}
                     for c in (r.output or {}).get('audio_cues', [])]
    return sorted(cues, key=lambda c: c['t'])
