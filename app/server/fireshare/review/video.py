"""Which file a reviewer's tool downloads for a Clip.

Second 0 of the file must be second 0 of the Transcript, which covers the whole recording.
The derived copies are cut from the trim, so only an untrimmed Clip may be served as one.
"""
from flask import current_app

COPIES = ('720p', '1080p', '480p')  # smallest download that is still good to review, first


def _trimmed(info):
    # Any sign of a trim counts: a saved trim has no `has_crop` until the crop is cut.
    return info is not None and (info.has_crop or info.start_time is not None or info.end_time is not None)


def review_file(video):
    """The Path to serve, or None when there is no file: the uncut original of a trimmed
    Clip, else its 720p, 1080p or 480p copy, else the original."""
    processed = current_app.config['PATHS']['processed']
    derived = processed / 'derived' / video.video_id
    copies = [] if _trimmed(video.info) else [derived / f'{video.video_id}-{height}.mp4' for height in COPIES]
    original = processed / 'video_links' / f'{video.video_id}{video.extension}'
    return next((path for path in [*copies, original] if path.exists()), None)
