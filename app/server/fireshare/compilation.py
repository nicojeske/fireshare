"""Highlight Compilations published back into the library.

Fork-only module. A Clip whose Source Note kind is `highlight_compilation` is a Highlight
Compilation; the note is the only marker. `compilation_use` links it to the Clips it was cut from.

Links go with the compilation, not with the Clip it used: a Clip that is deleted and uploaded
again has the same id and is still used by that compilation.
"""
from . import db
from .clock import iso
from .models import Video
from .source_note import SourceNote, save_source_note

KIND = 'highlight_compilation'


class CompilationUse(db.Model):
    __tablename__ = 'compilation_use'

    compilation_id = db.Column(db.String(32), primary_key=True)
    clip_id = db.Column(db.String(32), primary_key=True, index=True)


def is_compilation_note(note):
    """Whether an upload's Source Note fields (dict) mark a Highlight Compilation."""
    return (note.get('kind') or '').strip() == KIND


def compilation_ids():
    """The video ids of every Highlight Compilation."""
    return {v for (v,) in db.session.query(SourceNote.video_id).filter_by(kind=KIND)}


def is_compilation(video_id):
    return SourceNote.query.filter_by(video_id=video_id, kind=KIND).first() is not None


def parse_uses(value):
    """The upload's comma-separated `uses` -> list of Clip ids; ValueError names unknown ones."""
    ids = list(dict.fromkeys(i.strip() for i in (value or '').split(',') if i.strip()))
    known = {v for (v,) in db.session.query(Video.video_id).filter(Video.video_id.in_(ids))}
    unknown = [i for i in ids if i not in known]
    if unknown:
        raise ValueError(f"Unknown clip in uses: {', '.join(unknown)}")
    return ids


def record(video_id, note, clip_ids):
    """Save a Highlight Compilation's Source Note and the Clips it uses, replacing earlier links.
    Called before the scan indexes the upload, so no scan sees it unmarked."""
    forget(video_id)
    db.session.add_all(CompilationUse(compilation_id=video_id, clip_id=c) for c in clip_ids)
    save_source_note(video_id, note)  # commits


def used_in_section(video):
    """Clip Context `used_in`: the Highlight Compilations in the library that use this Clip."""
    compilations = (Video.query
                    .join(CompilationUse, CompilationUse.compilation_id == Video.video_id)
                    .join(SourceNote, SourceNote.video_id == Video.video_id)
                    .filter(CompilationUse.clip_id == video.video_id, SourceNote.kind == KIND)
                    .order_by(Video.created_at, Video.id))
    return [{'video_id': c.video_id, 'title': c.info.title if c.info else None,
             'uploaded_at': iso(c.created_at)} for c in compilations]


def forget(video_id):
    """Stage the deletion of a Highlight Compilation's links; the caller commits."""
    CompilationUse.query.filter_by(compilation_id=video_id).delete()
