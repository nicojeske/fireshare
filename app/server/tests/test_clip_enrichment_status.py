"""Clip page Enrichment status endpoint, through HTTP."""
from fireshare import db
from fireshare.enrichment.models import EnrichmentStep

from test_enrichment import keys, run, upload  # noqa: F401

URL = "/api/clips/{}/enrichment"


def get(client, vid):
    return client.get(URL.format(vid))


def set_status(app, vid, status):
    with app.app_context():
        EnrichmentStep.query.filter_by(video_id=vid).update({"status": status})
        db.session.commit()


def test_not_enriched_without_step_rows(admin_client, upload):  # noqa: F811
    vid = upload("a")  # no API keys: no rows are created
    assert get(admin_client, vid).get_json() == {"status": "not_enriched", "can_edit": True}


def test_in_progress_done_failed(app, admin_client, upload, keys, scribe_client):  # noqa: F811
    vid = upload("a")
    assert get(admin_client, vid).get_json()["status"] == "in_progress"
    run(app)
    assert get(admin_client, vid).get_json()["status"] == "done"
    scribe_client.error = "boom"
    set_status(app, vid, "pending")
    run(app)
    assert get(admin_client, vid).get_json()["status"] == "failed"


def test_running_is_in_progress(app, admin_client, upload, keys):  # noqa: F811
    vid = upload("a")
    set_status(app, vid, "running")
    assert get(admin_client, vid).get_json()["status"] == "in_progress"


def test_auth_and_edit_rights(admin_client, user_client, client, upload):  # noqa: F811
    vid = upload("a")  # uploaded by admin
    assert get(client, vid).status_code == 401
    assert get(admin_client, "nope").status_code == 404
    assert get(user_client, vid).get_json()["can_edit"] is False
