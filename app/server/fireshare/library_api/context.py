"""Clip Context assembly.

SECTIONS maps each top-level Clip Context key to a builder `(video) -> value`.
To fill a section from enrichment data, replace its builder; to add a key, add
an entry. Builders must work for a Clip with no Enrichment at all.

Time convention: stored times are naive datetimes and are read as UTC.
"""
from datetime import timezone

from .. import source_note
from ..models import VideoGameLink, VideoTagLink
from ..enrichment.context import audio_cues_section, steps_section, transcript_section, visual_section
from ..persons import Person, recorder_for


def as_utc(dt):
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def iso(dt):
    dt = as_utc(dt)
    return dt.isoformat() if dt else None


def effective_time(video):
    """(aware UTC datetime, 'recorded'|'uploaded') used for time-range matching."""
    if video.recorded_at is not None:
        return as_utc(video.recorded_at), 'recorded'
    return as_utc(video.created_at), 'uploaded'


def clip_section(video):
    info = video.info
    link = VideoGameLink.query.filter_by(video_id=video.video_id).first()
    tag_links = VideoTagLink.query.filter_by(video_id=video.video_id).all()
    _, time_source = effective_time(video)
    person_tag_ids = {p.tag_id for p in Person.query.all()}
    recorder = recorder_for(video)
    return {
        'id': video.video_id,
        'title': info.title if info else None,
        'description': info.description if info else None,
        'game': link.game.name if link and link.game else None,
        'tags': [{'name': tl.tag.name, 'person': tl.tag_id in person_tag_ids} for tl in tag_links if tl.tag],
        'uploader': video.uploader.mention_json() if video.uploader else None,
        'recorder': {'id': recorder.id, 'name': recorder.name} if recorder else None,
        'recorded_at': iso(video.recorded_at),
        'uploaded_at': iso(video.created_at),
        'time_source': time_source,
        'duration': info.duration if info else None,
        'start_time': info.start_time if info else None,
        'end_time': info.end_time if info else None,
    }


SECTIONS = {
    'clip': clip_section,
    'transcript': transcript_section,
    'visual': visual_section,
    'audio_cues': audio_cues_section,
    'steps': steps_section,
    'hints': source_note.hints_section,
}


def assemble_clip_context(video):
    return {key: build(video) for key, build in SECTIONS.items()}
