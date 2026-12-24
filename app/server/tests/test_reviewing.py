"""Who is reviewing a Clip right now: clients report it as open, renew that and leave. A report
counts for two minutes and is information only. Everything goes through HTTP, by session and by
API token."""
from datetime import timedelta

import pytest

from fireshare.clock import utcnow
from fireshare.review import reviewing
from test_review_right import QUEUE, REFUSED, REVIEWED, account, clip  # noqa: F401  (fixtures)

REVIEWING = "/api/clips/{}/reviewing"


@pytest.fixture
def clock(monkeypatch):
    """clock(seconds) moves the server's clock for the reports to that long after the test's start."""
    start = utcnow()

    def at(seconds):
        monkeypatch.setattr(reviewing, "utcnow", lambda: start + timedelta(seconds=seconds))
    at(0)
    return at


@pytest.fixture
def tim(account):  # noqa: F811
    return account("tim", "upload")


@pytest.fixture
def ana(account):  # noqa: F811
    return account("ana", "upload")


def report(caller, vid, **body):
    resp = caller.put(REVIEWING.format(vid), json=body) if body else caller.put(REVIEWING.format(vid))
    assert resp.status_code == 200, resp.get_data(as_text=True)
    return resp.get_json()


def named(caller, vid):
    """The names an entry of the queue shows."""
    entry = next(c for c in caller.get(QUEUE).get_json() if c["video_id"] == vid)
    return [u["username"] for u in entry["reviewing"]]


def test_a_report_names_the_others_who_have_the_clip_open(clip, tim, ana):  # noqa: F811
    vid = clip()
    assert report(tim.token, vid) == {"reported": True, "reviewing": []}
    answer = report(ana.session, vid)
    assert answer["reported"] is True
    assert answer["reviewing"] == [{"username": "tim", "display_name": None, "name": "tim", "avatar_url": None}]
    assert [u["username"] for u in report(tim.token, vid)["reviewing"]] == ["ana"]


def test_the_queue_names_who_is_reviewing_each_clip_but_never_the_caller(clip, admin_client, tim, ana):  # noqa: F811
    one, two = clip("a"), clip("b")
    report(tim.session, one)
    report(ana.token, one)
    assert named(admin_client, one) == ["ana", "tim"]
    assert named(admin_client, two) == []
    assert named(tim.session, one) == ["ana"]
    assert named(ana.session, one) == ["tim"]


def test_leaving_withdraws_the_report_and_may_be_repeated(clip, admin_client, tim, ana):  # noqa: F811
    vid = clip()
    for caller in (tim.session, tim.token):
        report(caller, vid)
        report(ana.token, vid)
        for _ in range(2):
            assert caller.delete(REVIEWING.format(vid)).status_code == 204
        assert named(admin_client, vid) == ["ana"]


def test_a_report_counts_for_two_minutes_unless_it_is_renewed(clip, clock, admin_client, tim, ana):  # noqa: F811
    vid = clip()
    report(tim.session, vid)
    report(ana.session, vid)
    clock(90)
    report(ana.session, vid)
    clock(119)
    assert named(admin_client, vid) == ["ana", "tim"]
    clock(121)
    assert named(admin_client, vid) == ["ana"]
    assert report(ana.session, vid)["reviewing"] == []
    clock(300)
    assert named(admin_client, vid) == []


def test_the_same_account_twice_sees_no_one_else(clip, admin_client, tim):  # noqa: F811
    vid = clip()
    report(tim.session, vid)
    assert report(tim.token, vid) == {"reported": True, "reviewing": []}
    assert report(tim.session, vid, only_if_free=True) == {"reported": True, "reviewing": []}
    assert named(tim.session, vid) == []
    assert named(admin_client, vid) == ["tim"]


def test_a_report_only_if_free_is_not_made_on_a_clip_someone_else_has_open(clip, clock, admin_client, tim, ana):  # noqa: F811
    vid = clip()
    report(tim.token, vid)
    answer = report(ana.token, vid, only_if_free=True)
    assert answer["reported"] is False and [u["username"] for u in answer["reviewing"]] == ["tim"]
    assert named(admin_client, vid) == ["tim"]
    clock(121)
    assert report(ana.token, vid, only_if_free=True) == {"reported": True, "reviewing": []}


def test_reports_need_the_review_right(clip, account, client, tim):  # noqa: F811
    private = clip(private=True)
    viewer = account("viewer", "view_private")
    for who in (tim, viewer):
        for caller in (who.session, who.token):
            for call in (caller.put, caller.delete):
                resp = call(REVIEWING.format(private))
                assert resp.status_code == 403 and resp.get_json() == REFUSED
    for caller in (tim.session, tim.token):
        assert caller.put(REVIEWING.format("nosuchclip")).status_code == 404
        assert caller.delete(REVIEWING.format("nosuchclip")).status_code == 404
    assert client.put(REVIEWING.format(private)).status_code == 401
    assert client.delete(REVIEWING.format(private)).status_code == 401


def test_a_report_blocks_nobody_and_leaves_the_review_state_alone(clip, admin_client, tim, ana):  # noqa: F811
    vid = clip()
    before = admin_client.get(QUEUE).get_json()[0]
    report(tim.session, vid)
    after = admin_client.get(QUEUE).get_json()[0]
    assert {**after, "reviewing": []} == before
    assert ana.token.put(REVIEWED.format(vid)).status_code == 200


def test_reports_go_away_with_their_clip(make_clip, enrichment_keys, app, admin_client, account):  # noqa: F811
    from conftest import run_enrichment
    path = make_clip("again.mp4")

    def upload():
        with path.open("rb") as f:
            assert admin_client.post("/api/upload", data={"file": (f, "again.mp4")},
                                     content_type="multipart/form-data").status_code == 201
        run_enrichment(app)
        return admin_client.get(QUEUE).get_json()[0]["video_id"]

    vid = upload()
    report(account("tim", "upload", "view_private").session, vid)
    assert named(admin_client, vid) == ["tim"]
    assert admin_client.delete(f"/api/video/delete/{vid}").status_code == 200
    assert upload() == vid  # the same file is the same Clip id
    assert named(admin_client, vid) == []


def test_reports_go_away_with_their_account(clip, account, admin_client, tim):  # noqa: F811
    vid = clip()
    report(tim.session, vid)
    assert admin_client.delete(f"/api/admin/users/{tim.id}").status_code == 200
    assert account("newcomer", "upload").id == tim.id  # SQLite hands the id out again
    assert named(admin_client, vid) == []
