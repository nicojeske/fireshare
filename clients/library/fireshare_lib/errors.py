"""Errors the client raises. Each carries the CLI exit code and says whether to retry or upgrade."""


class FireshareLibError(Exception):
    exit_code = 1


class ConfigError(FireshareLibError):
    exit_code = 2


class AuthError(FireshareLibError):
    exit_code = 2


class UnreachableError(FireshareLibError):
    """The server did not answer. Retry later."""
    exit_code = 3


class ClientTooOldError(FireshareLibError):
    """The server refuses this client version. Upgrade."""
    exit_code = 4


class NotFoundError(FireshareLibError):
    exit_code = 1


class ServerError(FireshareLibError):
    exit_code = 1
