"""One function per CLI command. Each returns parsed JSON and raises FireshareLibError."""
from pathlib import Path

from .config import Settings, load_settings, save_settings
from .errors import FireshareLibError
from .http import Client
from .timeutil import parse_bound


def _client(client: Client | None) -> Client:
    return client or Client(load_settings())


def login(url: str, token: str, config_file: Path | None = None) -> dict:
    """Check url + token against the server, then save them (mode 600). Saves nothing on failure."""
    if not url or not token:
        raise FireshareLibError("Both a server URL and a token are needed.")
    settings = Settings(url=url.rstrip("/"), token=token)
    info = Client(settings).get_json("/token-check")
    path = save_settings(settings, config_file)
    return {"ok": True, "config": str(path), **info}


def clip(video_id: str, client: Client | None = None) -> dict:
    """The Clip Context of one Clip. Never cached."""
    return _client(client).get_json(f"/clips/{video_id}/context")


def clips(from_, to, client: Client | None = None) -> list:
    """Clip Contexts for a time range, both ends inclusive. Highlight Compilations are left out.

    Bounds are ISO strings or datetimes; without an offset they are Europe/Berlin.
    """
    params = {"from": parse_bound(from_).isoformat(), "to": parse_bound(to).isoformat()}
    return _client(client).get_json("/clips/context", params=params)


def lore(client: Client | None = None) -> dict:
    """Group Lore: `{note, terms, hash}`."""
    return _client(client).get_json("/group-lore")
