"""Range bounds for `clips`: no offset means Europe/Berlin."""
from datetime import datetime
from zoneinfo import ZoneInfo

from .errors import FireshareLibError

BERLIN = ZoneInfo("Europe/Berlin")


def parse_bound(value) -> datetime:
    """Offset-aware datetime for an ISO string or datetime; a naive one is read as Europe/Berlin."""
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.strip())
        except ValueError:
            raise FireshareLibError(f"{value!r} is not an ISO-8601 timestamp (e.g. 2026-05-01T18:00)")
    if value.tzinfo is None:
        value = value.replace(tzinfo=BERLIN)
    return value
