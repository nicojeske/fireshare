"""The fork_013 data migration deletes confirmed voice samples that no Speaker owns, and
keeps seed samples and samples still tied to a Speaker. The orphan is built through the
service helper; the migration is run for real (downgrade one step, upgrade again)."""

from conftest import MIGRATIONS, TWO, confirm_speaker


def test_migration_deletes_only_orphaned_confirmed_samples(app, enriched, admin_client, person):
    from flask_migrate import downgrade, upgrade
    from fireshare import db
    from fireshare.speakers import SEED, VoiceSample, service

    ana = person("ana")
    clip = enriched("a", TWO, {"speaker_0": [1, 0, 0, 0]})
    confirm_speaker(admin_client, clip, "speaker_0", ana["id"])
    assert admin_client.put(f"/api/clips/{clip}/reviewed").status_code == 200

    with app.app_context():
        tied = VoiceSample.query.filter(VoiceSample.source_speaker_id.isnot(None)).one().id
        service.add_sample(ana["id"], [0, 1, 0, 0])
        service.add_sample(ana["id"], [0, 0, 1, 0], origin=SEED)
        db.session.commit()
        orphan = VoiceSample.query.filter_by(source_speaker_id=None, origin="confirmed").one().id
        seed = VoiceSample.query.filter_by(origin=SEED).one().id

        downgrade(directory=str(MIGRATIONS), revision="fork_012_gemini_transcript_hash")
        upgrade(directory=str(MIGRATIONS))
        db.session.remove()

        left = {s.id for s in VoiceSample.query.all()}
        assert left == {tied, seed}
        assert orphan not in left
