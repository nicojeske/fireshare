"""Seed import of labelled Speakers (#48). Synthetic label files only; no real data."""
import json

from click.testing import CliRunner

from test_speakers import TWO, confirm, enriched, person, speakers  # noqa: F401  (shared fixtures)
from test_enrichment import ctx, keys, run, upload  # noqa: F401


def _labels(tmp_path, entries):
    p = tmp_path / "labels.json"
    p.write_text(json.dumps(entries))
    return str(p)


def _words(label, start, end):
    return [{"word": "x", "type": "word", "start": start, "end": end, "speaker_label": label}]


def _import(path):
    from fireshare.cli import cli
    return CliRunner().invoke(cli, ["import-speaker-labels", path])


def test_seed_import_confirms_skips_reports_and_is_idempotent(app, enriched, admin_client, person, tmp_path):
    person("ana")
    a = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    b = enriched("b", TWO, {"speaker_0": [1, 0, 0, 0]})
    labels = _labels(tmp_path, [
        # the labelled run's speaker_9 covers 0-1.8 of enriched speaker_0 (0-2): 90%
        {"id": a, "speakers": {"speaker_9": "Ana", "speaker_8": "mixed", "speaker_7": "bob", "speaker_6": "ana"},
         "words": _words("speaker_9", 0.0, 1.8) + _words("speaker_8", 2.0, 3.0)
         + _words("speaker_7", 0.0, 1.0) + _words("speaker_6", 10.0, 12.0)},
        {"id": "f" * 32, "speakers": {"speaker_0": "ana"}, "words": _words("speaker_0", 0, 1)},
    ])
    assert speakers(admin_client, b)["speaker_0"]["status"] == "anonymous"
    r = _import(labels)
    assert r.exit_code == 0, r.output
    assert "Imported 1, already imported 0, skipped 4" in r.output
    assert "clip not enriched" in r.output and "no Speaker overlaps" in r.output and "bob" in r.output
    assert speakers(admin_client, a)["speaker_0"]["status"] == "confirmed"
    assert speakers(admin_client, b)["speaker_0"]["name"] == "ana"  # suggestions change elsewhere
    assert "Imported 0, already imported 1" in _import(labels).output
    with app.app_context():
        from fireshare.speakers import VoiceSample
        assert [s.origin for s in VoiceSample.query.all()] == ["seed"]


def test_seed_import_accepts_a_directory_and_keeps_existing_confirmation(enriched, admin_client, person, tmp_path):
    person("ana")
    bob = person("bob")
    a = enriched("a", TWO, {})
    confirm(admin_client, a, "speaker_0", bob["id"])
    d = tmp_path / "labels"
    d.mkdir()
    (d / "one.json").write_text(json.dumps({"id": a, "speakers": {"s": "ana"}, "words": _words("s", 0, 2)}))
    r = _import(str(d))
    assert "already confirmed as someone else" in r.output and "Imported 0" in r.output
    assert speakers(admin_client, a)["speaker_0"]["name"] == "bob"
