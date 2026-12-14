"""Enrichment: ingest, runner, retry, restart recovery, claims, delete, normaliser."""
import threading

import pytest

from fireshare.enrichment import registry, runner
from fireshare.enrichment.models import EnrichmentStep
from fireshare.enrichment.providers import Adapter
from fireshare.enrichment.steps import ebur128
from conftest import clip_context, run_enrichment

CTX = "/api/library/clips/{}/context"


def _log(levels):
    """ffmpeg ebur128 log shape, one momentary reading per 100 ms."""
    return "\n".join(
        f"[Parsed_ebur128_0 @ 0x1] t: {i / 10:.4f}  TARGET:-23 LUFS    M: {m:.1f} S: -70.0     I: -70.0 LUFS       LRA:   0.0 LU"
        for i, m in enumerate(levels)) + "\nSummary:\n"


def test_ingest_and_run_gives_steps_and_audio_cues(app, admin_client, upload_clip, enrichment_keys, fake_ebur128):
    vid = upload_clip("a")
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["status"] == "pending"
    run_enrichment(app)
    c = clip_context(admin_client, vid)
    s = c["steps"]["ebur128"]
    assert (s["status"], s["provider"], s["model"], s["prompt_version"]) == ("done", "fake", "fake-1", "7")
    assert s["finished_at"] and s["lore_hash"] is None
    assert [x for x in c["audio_cues"] if x["source"] == "ebur128"] == [{"t": 1.5, "source": "ebur128", "kind": "loudness_jump",
                                "direction": "up", "delta_lu": 12.0}]
    assert "raw-response" not in str(c)


def test_real_ffmpeg_adapter_runs_on_generated_clip(app, admin_client, upload_clip, enrichment_keys):
    vid = upload_clip("real")
    run_enrichment(app)
    s = clip_context(admin_client, vid)["steps"]["ebur128"]
    assert (s["status"], s["provider"]) == ("done", "ffmpeg")


def test_clip_whose_poster_fails_is_still_enriched(app, admin_client, upload_clip, enrichment_keys, fake_ebur128, monkeypatch):
    from fireshare import util
    monkeypatch.setattr(util, "create_poster", lambda *a, **k: False)
    vid = upload_clip("noposter")
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["status"] == "pending"


@pytest.mark.parametrize("missing", ["ELEVENLABS_API_KEY", "OPENROUTER_API_KEY"])
def test_missing_key_creates_nothing(app, admin_client, upload_clip, enrichment_keys, monkeypatch, missing):
    monkeypatch.delenv(missing)
    vid = upload_clip("off")
    assert clip_context(admin_client, vid)["steps"] == {}
    assert run_enrichment(app) == 0


def test_off_state_is_logged(app, enrichment_keys, monkeypatch):
    from fireshare import enrichment, logger
    lines = []
    monkeypatch.setattr(logger, "info", lines.append)
    monkeypatch.delenv("OPENROUTER_API_KEY")
    enrichment.log_status()
    assert any("Enrichment is off" in line and "OPENROUTER_API_KEY" in line for line in lines)


def test_failing_step_retried_three_times_then_failed(app, admin_client, upload_clip, enrichment_keys, fake_ebur128):
    fake_ebur128.fail = True
    vid = upload_clip("f")
    run_enrichment(app)
    s = clip_context(admin_client, vid)["steps"]["ebur128"]
    assert (s["status"], s["error"]) == ("failed", "boom")
    assert fake_ebur128.calls == 3
    assert run_enrichment(app) == 0


def test_running_step_goes_back_to_pending_and_completes(app, admin_client, upload_clip, enrichment_keys, fake_ebur128):
    vid = upload_clip("r")
    with app.app_context():
        from fireshare import db
        EnrichmentStep.query.update({"status": "running"})
        db.session.commit()
        assert runner.run_until_idle() == 0
        runner.reset_running()
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["status"] == "pending"
    run_enrichment(app)
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["status"] == "done"


def test_startup_reset_leaves_a_step_a_live_runner_is_still_running(app, admin_client, upload_clip, enrichment_keys, fake_ebur128):
    import fcntl
    vid = upload_clip("live")
    with app.app_context():
        from fireshare import db
        EnrichmentStep.query.update({"status": "running"})
        db.session.commit()
        # another process (the worker being recycled) holds the runner lock
        with open(app.config["PATHS"]["data"] / "enrichment.lock", "w") as held:
            fcntl.flock(held, fcntl.LOCK_EX)
            runner.reset_running()
    assert clip_context(admin_client, vid)["steps"]["ebur128"]["status"] == "running"


def test_only_one_of_two_concurrent_claims_wins(app, admin_client, upload_clip, enrichment_keys, fake_ebur128):
    upload_clip("c")
    with app.app_context():
        row_id = EnrichmentStep.query.filter_by(step="ebur128").one().id
    wins, barrier = [], threading.Barrier(2)

    def attempt():
        with app.app_context():
            barrier.wait()
            wins.append(runner.claim(row_id))

    ts = [threading.Thread(target=attempt) for _ in range(2)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert sorted(wins) == [False, True]


def test_prerequisites_gate_claiming_and_pass_outputs(app, admin_client, upload_clip, enrichment_keys, fake_ebur128):
    class Dep(Adapter):
        provider, model = "dep", "dep-1"
        saw = None

        def run(self, inp):
            Dep.saw = inp.prerequisites
            return "r", {"ok": True}

    registry.register_step("dep", prerequisites=("ebur128",), adapter=Dep())
    try:
        vid = upload_clip("p")
        with app.app_context():
            from fireshare import db
            # dep is the only pending row: not claimable while ebur128 is not done
            EnrichmentStep.query.filter(EnrichmentStep.step != "dep").update({"status": "running"})
            db.session.commit()
            assert runner.claim_next() is None
            EnrichmentStep.query.filter(EnrichmentStep.step != "dep").update({"status": "pending"})
            db.session.commit()
        run_enrichment(app)
        steps = clip_context(admin_client, vid)["steps"]
        assert steps["dep"]["status"] == "done"
        assert Dep.saw == {"ebur128": {"jumps": [{"t": 1.5, "direction": "up", "delta_lu": 12.0}]}}
    finally:
        registry._STEPS.pop("dep")


def test_delete_clip_removes_rows_and_raw_files(app, admin_client, upload_clip, enrichment_keys, fake_ebur128, tmp_path):
    vid = upload_clip("d")
    run_enrichment(app)
    raw_dir = tmp_path / "data" / "enrichment" / vid
    assert raw_dir.exists()
    assert admin_client.delete(f"/api/video/delete/{vid}").status_code == 200
    assert not raw_dir.exists()
    with app.app_context():
        assert EnrichmentStep.query.count() == 0


def _step_totals(client):
    steps = client.get("/api/admin/enrichment").get_json()["steps"]
    return sum(s[k] for s in steps for k in ("done", "pending", "running", "failed"))


@pytest.mark.parametrize("route", ["video", "bulk", "tag"])
def test_every_delete_route_leaves_no_enrichment_rows(app, admin_client, upload_clip, enrichment_keys, fake_ebur128, route):
    vid = upload_clip("gone")
    run_enrichment(app)
    assert _step_totals(admin_client) > 0
    if route == "video":
        assert admin_client.delete(f"/api/video/delete/{vid}").status_code == 200
    elif route == "bulk":
        assert admin_client.post("/api/admin/files/bulk-delete", json={"video_ids": [vid]}).status_code == 200
    else:
        tag = admin_client.post("/api/tags", json={"name": "doomed"}).get_json()["id"]
        assert admin_client.post(f"/api/videos/{vid}/tags", json={"tag_id": tag}).status_code in (200, 201)
        assert admin_client.delete(f"/api/tags/{tag}?delete_videos=true").status_code == 200
    assert admin_client.get(CTX.format(vid)).status_code == 404
    assert _step_totals(admin_client) == 0


def test_normaliser_finds_jump_up_and_down():
    out = ebur128.normalise(_log([-40.0] * 30 + [-14.0] * 30 + [-40.0] * 30))
    assert [(j["direction"], round(j["t"])) for j in out["jumps"]] == [("up", 3), ("down", 6)]


def test_normaliser_steady_empty_and_malformed():
    assert ebur128.normalise(_log([-23.0] * 50)) == {"jumps": []}
    assert ebur128.normalise("") == {"jumps": []}
    assert ebur128.normalise(None) == {"jumps": []}
    assert ebur128.normalise("t: abc M: x\nnot a line\n") == {"jumps": []}
    assert ebur128.normalise(_log([-120.0] * 20)) == {"jumps": []}
