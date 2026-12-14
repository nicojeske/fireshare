"""Settings: config file at ~/.config/fireshare-lib/config.toml, overridden by env vars."""
import os
import tempfile
import tomllib
from dataclasses import dataclass
from pathlib import Path

from .errors import ConfigError

ENV_URL = "FIRESHARE_URL"
ENV_TOKEN = "FIRESHARE_TOKEN"


def config_path() -> Path:
    return Path.home() / ".config" / "fireshare-lib" / "config.toml"


@dataclass(frozen=True)
class Settings:
    url: str
    token: str


def _read_file(path: Path) -> dict:
    try:
        with path.open("rb") as f:
            return tomllib.load(f)
    except FileNotFoundError:
        return {}
    except (tomllib.TOMLDecodeError, OSError) as e:
        raise ConfigError(f"Cannot read {path}: {e}")


def load_settings(path: Path | None = None, env=None) -> Settings:
    env = os.environ if env is None else env
    data = _read_file(path or config_path())
    url = env.get(ENV_URL) or data.get("url")
    token = env.get(ENV_TOKEN) or data.get("token")
    if not url or not token:
        raise ConfigError(f"No server configured. Run `fireshare-lib login`, "
                          f"or set {ENV_URL} and {ENV_TOKEN}.")
    return Settings(url=url.rstrip("/"), token=token)


def _quote(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def save_settings(settings: Settings, path: Path | None = None) -> Path:
    """Write the config with mode 600 (the file never exists with wider permissions)."""
    path = path or config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".config-")  # mkstemp creates 0600
    try:
        with os.fdopen(fd, "w") as f:
            f.write(f"url = {_quote(settings.url)}\ntoken = {_quote(settings.token)}\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    return path
