"""Enrichment admin: staleness, counts, backfill, retry failed, re-run, CLI parity."""
import pytest
from click.testing import CliRunner

from fireshare import cli as cli_module
from fireshare.enrichment import registry
from fireshare.enrichment.providers import Adapter
from conftest import clip_context, run_enrichment


BASE = "/api/admin/enrichment"


class Dep(Adapter):
    provider, model, prompt_version = "dep", "dep-1", "1"

    def __init__(self):
        self.runs = iter(range(1, 100))

    def run(self, inp):
        self.model = f"dep-{next(self.runs)}"  # shows in Clip Context: which run produced the result
        return "raw", {"ok": True}


@pytest.fixture
def dep(app):
    """A second step that depends on ebur128, as scribe/gemini/embed will."""
    registry.register_step("dep", prerequisites=("ebur128",), adapter=Dep())
    yield registry.get("dep").adapter
    registry._STEPS.pop("dep", None)


def counts(client, step="ebur128"):
    s = client.get(BASE).get_json()
    return next(x for x in s["steps"] if x["step"] == step)


def dep_row(client, vid, step="dep"):
    """(status, model) of a step as Clip Context shows it."""
    s = clip_context(client, vid)["steps"][step]
    return s["status"], s["model"]


def test_routes_refuse_non_admins(client, user_client):
    for c, code in ((client, 401), (user_client, 403)):
        assert c.get(BASE).status_code == code
        assert c.post(BASE + "/backfill").status_code == code
        assert c.post(BASE + "/retry-failed", json={"step": "ebur128"}).status_code == code
        assert c.post(BASE + "/rerun", json={"step": "ebur128"}).status_code == code


def test_status_reports_keys_and_off_reason(admin_client, monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    s = admin_client.get(BASE).get_json()
    assert s["enabled"] is False
    assert s["keys"] == {"OPENROUTER_API_KEY": False}
    assert "OPENROUTER_API_KEY" in s["reason"]
    monkeypatch.setenv("OPENROUTER_API_KEY", "secret-value")
    s = admin_client.get(BASE).get_json()
    assert (s["enabled"], s["keys"], s["reason"]) == (True, {"OPENROUTER_API_KEY": True}, None)
    assert "secret-value" not in str(s)


def test_backfill_creates_rows_then_run_enriches(app, admin_client, upload_clip, fake_ebur128, monkeypatch):
    vid = upload_clip("a")  # uploaded while Enrichment is off: no rows
    assert clip_context(admin_client, vid)["steps"] == {}
    assert admin_client.post(BASE + "/backfill").status_code == 400
    monkeypatch.setenv("OPENROUTER_API_KEY", "y")
    # one row per registered step (ebur128, scribe, and later gemini/embed)
    assert admin_client.post(BASE + "/backfill").get_json() == {"count": len(registry.step_names())}
    assert admin_client.post(BASE + "/backfill").get_json() == {"count": 0}
    assert counts(admin_client)["pending"] == 1
    run_enrichment(app)
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["status"] == "done"
    assert counts(admin_client)["done"] == 1


def test_prompt_version_bump_marks_stale_in_counts_and_context(app, admin_client, upload_clip, enrichment_keys, fake_ebur128):
    vid = upload_clip("a")
    run_enrichment(app)
    assert counts(admin_client)["stale"] == 0
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["stale"] is False
    fake_ebur128.prompt_version = "8"
    assert counts(admin_client)["stale"] == 1
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["stale"] is True


def test_rerun_stale_resets_dependents_and_overwrites(app, admin_client, upload_clip, enrichment_keys, fake_ebur128, dep):
    vid = upload_clip("a")
    run_enrichment(app)
    assert dep_row(admin_client, vid) == ("done", "dep-1")
    fake_ebur128.prompt_version = "8"
    assert admin_client.post(BASE + "/rerun", json={"step": "ebur128"}).get_json() == {"count": 2}
    assert dep_row(admin_client, vid)[0] == "pending"
    assert counts(admin_client)["pending"] == 1 and counts(admin_client, "dep")["pending"] == 1
    run_enrichment(app)
    assert dep_row(admin_client, vid) == ("done", "dep-2")
    assert counts(admin_client)["stale"] == 0
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["prompt_version"] == "8"


def test_rerun_chosen_clips_touches_only_those(app, admin_client, upload_clip, enrichment_keys, fake_ebur128, dep):
    a, b = upload_clip("a"), upload_clip("b")
    run_enrichment(app)
    assert admin_client.post(BASE + "/rerun", json={"step": "ebur128", "video_ids": [a]}).get_json() == {"count": 2}
    assert dep_row(admin_client, a)[0] == "pending" and dep_row(admin_client, b)[0] == "done"
    assert admin_client.post(BASE + "/rerun", json={"step": "ebur128", "video_ids": ["nope"]}).status_code == 400
    assert admin_client.post(BASE + "/rerun", json={"step": "bogus"}).status_code == 400


def test_retry_failed_resets_only_failed_rows_of_the_step(app, admin_client, upload_clip, enrichment_keys, fake_ebur128, dep):
    a = upload_clip("a")
    fake_ebur128.fail = True
    run_enrichment(app)  # ebur128 fails 3x; dep never runs
    assert counts(admin_client)["failed"] == 1
    assert dep_row(admin_client, a)[0] == "pending"
    fake_ebur128.fail = False
    assert admin_client.post(BASE + "/retry-failed", json={"step": "dep"}).get_json() == {"count": 0}
    assert counts(admin_client)["failed"] == 1
    assert admin_client.post(BASE + "/retry-failed", json={"step": "ebur128"}).get_json() == {"count": 1}
    run_enrichment(app)
    assert counts(admin_client)["done"] == 1 and dep_row(admin_client, a)[0] == "done"


def invoke(*args):
    return CliRunner().invoke(cli_module.cli, list(args), catch_exceptions=False)


def test_cli_commands_match_routes(app, admin_client, upload_clip, enrichment_keys, fake_ebur128, dep):
    a, b = upload_clip("a"), upload_clip("b")
    run_enrichment(app)
    assert "ebur128: done 2" in invoke("enrichment-status").output
    fake_ebur128.prompt_version = "8"
    assert "Reset 4 row(s)" in invoke("enrichment-rerun", "--step", "ebur128").output
    run_enrichment(app)
    assert "Reset 2 row(s)" in invoke("enrichment-rerun", "--step", "ebur128", "--clip", a).output
    assert dep_row(admin_client, b)[0] == "done"
    run_enrichment(app)
    fake_ebur128.fail = True
    invoke("enrichment-rerun", "--step", "ebur128", "--clip", a)
    run_enrichment(app)
    assert "Reset 1 row(s)" in invoke("enrichment-retry-failed", "--step", "ebur128").output
    assert "Created 0 step row(s)" in invoke("enrichment-backfill").output
    assert invoke("enrichment-rerun", "--step", "bogus").exit_code != 0
