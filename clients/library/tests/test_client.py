"""fireshare-lib against the real app: library functions first, then the CLI."""
import json
import os
import stat
import subprocess
import sys
from datetime import datetime

import pytest

import fireshare_lib
from fireshare_lib import cli
from fireshare_lib.config import Settings, config_path


def run_cli(capsys, *argv):
    code = cli.main(list(argv))
    out = capsys.readouterr()
    return code, out.out, out.err


# --- login and config ---------------------------------------------------------

def test_login_with_good_token_saves_config_mode_600(server_url, token):
    result = fireshare_lib.login(server_url, token)
    assert result["ok"] is True and result["server_version"]
    path = config_path()
    assert result["config"] == str(path)
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    # the saved config is enough to work without env vars
    assert fireshare_lib.lore() == {"note": "", "terms": [], "hash": ""}


def test_login_with_bad_token_fails_and_writes_nothing(server_url):
    with pytest.raises(fireshare_lib.AuthError):
        fireshare_lib.login(server_url, "fsr_not-a-real-token")
    assert not config_path().exists()


def test_env_vars_override_config_file(server_url, token, monkeypatch):
    fireshare_lib.login(server_url, token)
    # a valid config file, but the env says otherwise: the env wins
    monkeypatch.setenv("FIRESHARE_TOKEN", "fsr_wrong")
    with pytest.raises(fireshare_lib.AuthError):
        fireshare_lib.lore()
    monkeypatch.setenv("FIRESHARE_TOKEN", token)
    monkeypatch.setenv("FIRESHARE_URL", "http://127.0.0.1:1")
    with pytest.raises(fireshare_lib.UnreachableError):
        fireshare_lib.lore()


def test_no_credentials_is_a_config_error():
    with pytest.raises(fireshare_lib.ConfigError, match="login"):
        fireshare_lib.lore()


def test_config_file_with_odd_characters_round_trips(server_url, token):
    from fireshare_lib.config import load_settings, save_settings
    save_settings(Settings(url=server_url, token='a"b\\c'))
    assert load_settings(env={}).token == 'a"b\\c'


# --- clip, clips, lore --------------------------------------------------------

def test_clip_returns_the_servers_clip_context(credentials, upload):
    vid = upload("hello")
    ctx = fireshare_lib.clip(vid)
    assert ctx["clip"]["id"] == vid and ctx["clip"]["title"] == "hello"
    assert {"clip", "transcript", "visual", "audio_cues", "steps", "hints"} <= set(ctx)


def test_unknown_clip_is_not_found(credentials):
    with pytest.raises(fireshare_lib.NotFoundError):
        fireshare_lib.clip("nope")


def test_lore_returns_group_lore(credentials, app):
    from fireshare.group_lore import save_group_lore
    with app.app_context():
        save_group_lore("Hans is the loud one.", ["Hansi", "Kasi"], None)
    result = fireshare_lib.lore()
    assert result["note"] == "Hans is the loud one."
    assert result["terms"] == ["Hansi", "Kasi"]
    assert result["hash"]


def test_clips_range_is_berlin_by_default_and_inclusive(credentials, upload, set_recorded_at):
    # 2026-05-01 is CEST (UTC+2): 18:00 Berlin = 16:00 UTC, stored naive UTC
    before = upload("before")
    start = upload("start")
    middle = upload("middle")
    end = upload("end")
    after = upload("after")
    set_recorded_at(before, datetime(2026, 5, 1, 15, 59, 59))
    set_recorded_at(start, datetime(2026, 5, 1, 16, 0, 0))
    set_recorded_at(middle, datetime(2026, 5, 1, 17, 30, 0))
    set_recorded_at(end, datetime(2026, 5, 1, 20, 0, 0))
    set_recorded_at(after, datetime(2026, 5, 1, 20, 0, 1))

    found = fireshare_lib.clips("2026-05-01T18:00", "2026-05-01T22:00")
    assert [c["clip"]["id"] for c in found] == [start, middle, end]

    # an explicit offset is honoured, not reinterpreted as Berlin
    found = fireshare_lib.clips("2026-05-01T16:00:00+00:00", "2026-05-01T17:30:00+00:00")
    assert [c["clip"]["id"] for c in found] == [start, middle]


def test_clips_accepts_datetime_objects(credentials, upload, set_recorded_at):
    vid = upload("dt")
    set_recorded_at(vid, datetime(2026, 1, 10, 11, 0, 0))  # winter: 12:00 Berlin
    found = fireshare_lib.clips(datetime(2026, 1, 10, 12, 0), datetime(2026, 1, 10, 12, 0))
    assert [c["clip"]["id"] for c in found] == [vid]


def test_clips_rejects_garbage_timestamp(credentials):
    with pytest.raises(fireshare_lib.FireshareLibError, match="ISO-8601"):
        fireshare_lib.clips("yesterday", "today")


# --- errors -------------------------------------------------------------------

def test_unreachable_server_says_retry(dead_url, token, monkeypatch):
    monkeypatch.setenv("FIRESHARE_URL", dead_url)
    monkeypatch.setenv("FIRESHARE_TOKEN", token)
    with pytest.raises(fireshare_lib.UnreachableError, match="retry"):
        fireshare_lib.lore()


def test_too_old_client_says_upgrade(credentials, app):
    app.config["LIBRARY_MIN_CLIENT_VERSION"] = "99.0.0"
    with pytest.raises(fireshare_lib.ClientTooOldError, match="[Uu]pgrade"):
        fireshare_lib.lore()


def test_error_kinds_have_distinct_exit_codes():
    codes = {fireshare_lib.UnreachableError.exit_code, fireshare_lib.ClientTooOldError.exit_code,
             fireshare_lib.AuthError.exit_code}
    assert len(codes) == 3 and 0 not in codes


# --- the CLI ------------------------------------------------------------------

def test_cli_login_then_commands(server_url, token, upload, capsys):
    code, out, _ = run_cli(capsys, "login", "--url", server_url, "--token", token)
    assert code == 0 and json.loads(out)["ok"] is True
    assert stat.S_IMODE(os.stat(config_path()).st_mode) == 0o600

    vid = upload("cli-clip")
    code, out, _ = run_cli(capsys, "clip", vid)
    assert code == 0 and json.loads(out)["clip"]["title"] == "cli-clip"

    code, out, _ = run_cli(capsys, "lore")
    assert code == 0 and json.loads(out) == {"note": "", "terms": [], "hash": ""}


def test_cli_login_bad_token_exits_nonzero_and_writes_nothing(server_url, capsys):
    code, out, err = run_cli(capsys, "login", "--url", server_url, "--token", "fsr_bad")
    assert code == fireshare_lib.AuthError.exit_code
    assert out == "" and "token" in err
    assert not config_path().exists()


def test_cli_clips_range(credentials, upload, set_recorded_at, capsys):
    vid = upload("ranged")
    set_recorded_at(vid, datetime(2026, 5, 1, 16, 0, 0))
    code, out, _ = run_cli(capsys, "clips", "--from", "2026-05-01T18:00", "--to", "2026-05-01T18:00")
    assert code == 0
    assert [c["clip"]["id"] for c in json.loads(out)] == [vid]


def test_cli_unreachable_and_too_old_exit_codes(credentials, app, dead_url, monkeypatch, capsys):
    app.config["LIBRARY_MIN_CLIENT_VERSION"] = "99.0.0"
    code, out, err = run_cli(capsys, "lore")
    assert code == fireshare_lib.ClientTooOldError.exit_code and out == "" and "pgrade" in err

    monkeypatch.setenv("FIRESHARE_URL", dead_url)
    code, out, err = run_cli(capsys, "lore")
    assert code == fireshare_lib.UnreachableError.exit_code and out == "" and "retry" in err


def test_console_script_module_runs_as_a_process(credentials, upload):
    vid = upload("proc")
    proc = subprocess.run([sys.executable, "-m", "fireshare_lib.cli", "clip", vid],
                          capture_output=True, text=True, env=os.environ.copy())
    assert proc.returncode == 0, proc.stderr
    assert json.loads(proc.stdout)["clip"]["id"] == vid
