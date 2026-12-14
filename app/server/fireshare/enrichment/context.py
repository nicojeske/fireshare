"""Clip Context builders for the enrichment-backed sections."""
from .models import DONE, FAILED, EnrichmentStep


def steps_section(video):
    from ..library_api.context import iso  # lazy: library_api.context imports this module
    from .admin import is_stale
    return {r.step: {'status': r.status, 'stale': is_stale(r), 'provider': r.provider, 'model': r.model,
                     'prompt_version': r.prompt_version, 'lore_hash': r.lore_hash,
                     'finished_at': iso(r.finished_at),
                     'error': r.last_error if r.status == FAILED else None}
            for r in EnrichmentStep.query.filter_by(video_id=video.video_id)}


def transcript_section(video):
    """The Transcript from the scribe step; each Speaker is confirmed, suggested or anonymous."""
    from ..speakers.service import speaker_views
    row = EnrichmentStep.query.filter_by(video_id=video.video_id, step='scribe', status=DONE).first()
    out = (row.output or {}) if row else {}
    if 'words' not in out:
        return {}
    return {'language': out.get('language'),
            'speakers': speaker_views(video, out['speakers']),
            'turns': out['turns'], 'words': out['words']}


def visual_section(video):
    """Summary, visual summary, events, HUD and Key Moment from the gemini step."""
    row = EnrichmentStep.query.filter_by(video_id=video.video_id, step='gemini', status=DONE).first()
    out = (row.output or {}) if row else {}
    if 'summary' not in out:
        return {}
    return {k: out.get(k) for k in ('summary', 'visual_summary', 'visual_events', 'key_moment', 'hud')}


def audio_cues_section(video):
    """Time-coded cues from every done step that yields some, tagged by source."""
    cues = []
    for r in EnrichmentStep.query.filter_by(video_id=video.video_id, status=DONE):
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
