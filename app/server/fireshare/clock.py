"""Time helpers for fork code. Stored datetimes are naive UTC; output is ISO-8601 with +00:00."""
from datetime import datetime, timezone


def utcnow():
    """Now as a naive UTC datetime (the storage convention)."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def as_utc(dt):
    """Naive datetimes are read as UTC; aware ones are converted."""
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def iso(dt):
    dt = as_utc(dt)
    return dt.isoformat() if dt else None
