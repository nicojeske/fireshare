"""HTTP transport: auth and version headers, and mapping failures to clear errors.

Later commands (fetch, cache prune) reuse `Client.request` / `Client.get_json`.
"""
import requests

from .config import Settings
from .errors import (AuthError, ClientTooOldError, FireshareLibError, NotFoundError,
                     ServerError, UnreachableError)

VERSION_HEADER = "X-Fireshare-Client-Version"
API = "/api/library"


def client_version() -> str:
    from . import __version__
    return __version__


class Client:
    def __init__(self, settings: Settings, timeout: float = 30):
        self.settings = settings
        self.timeout = timeout

    def request(self, path: str, params=None, stream: bool = False, headers=None,
                method: str = "GET") -> requests.Response:
        url = self.settings.url + API + path
        hdrs = {"Authorization": f"Bearer {self.settings.token}",
                VERSION_HEADER: client_version(), **(headers or {})}
        try:
            resp = requests.request(method, url, params=params, headers=hdrs,
                                    stream=stream, timeout=self.timeout)
        except requests.RequestException as e:
            raise UnreachableError(
                f"Cannot reach the Fireshare server at {self.settings.url} ({type(e).__name__}). "
                f"Check the URL and your network, then retry.") from e
        self._raise_for_status(resp)
        return resp

    def get_json(self, path: str, params=None):
        resp = self.request(path, params=params)
        try:
            return resp.json()
        except ValueError:
            raise ServerError(f"Server at {self.settings.url} did not return JSON for {path}. "
                              f"Is the URL a Fireshare server?")

    @staticmethod
    def _message(resp) -> str:
        try:
            return resp.json().get("error") or resp.reason
        except (ValueError, AttributeError):
            return resp.reason or f"HTTP {resp.status_code}"

    def _raise_for_status(self, resp):
        code = resp.status_code
        if code < 400:
            return
        msg = self._message(resp)
        if code == 426:
            raise ClientTooOldError(f"{msg} (installed fireshare-lib {client_version()}). "
                                    f"Upgrade the client; retrying will not help.")
        if code in (401, 403):
            raise AuthError(f"The server rejected the token ({code}: {msg}). "
                            f"Run `fireshare-lib login` with a valid read-only token.")
        if code == 404:
            raise NotFoundError(msg)
        if code == 429:
            wait = resp.headers.get("Retry-After")
            raise FireshareLibError(f"Too many requests; retry in {wait or 'a while'} seconds.")
        raise ServerError(f"Server error {code}: {msg}")
