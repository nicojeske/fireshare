"""Client for the Fireshare library API.

Every CLI command is also an importable function here; they return parsed JSON
(dicts and lists) and raise `FireshareLibError` subclasses.
"""
__version__ = "0.2.0"

from .commands import clip, clips, login, lore  # noqa: E402
from .fetch import cache_prune, fetch  # noqa: E402
from .errors import (AuthError, ClientTooOldError, ConfigError, FireshareLibError,  # noqa: E402
                     NotFoundError, ServerError, UnreachableError)

__all__ = ["fetch", "cache_prune", "clip", "clips", "lore", "login", "__version__", "FireshareLibError", "AuthError",
           "ClientTooOldError", "ConfigError", "NotFoundError", "ServerError", "UnreachableError"]
