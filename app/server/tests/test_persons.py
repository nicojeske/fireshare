"""Persons: person tags linked to Users, the Recorder, and the candidate-Person functions."""
import pytest

CTX = "/api/library/clips/{}/context"
PERSONS = "/api/admin/persons"


@pytest.fixture
def upload(app, make_clip):
    counter = iter(range(1000))

    def _upload(client, title="clip"):
        n = next(counter)
        clip = make_clip(f"{title}.mp4", duration=1.0, color=["red", "blue", "green", "yellow", "white"][n % 5],
                         freq=300 + 50 * n)
        with clip.open("rb") as f:
            assert client.post("/api/upload", data={"file": (f, f"{title}.mp4")},
                               content_type="multipart/form-data").status_code == 201
        from fireshare.models import Video, VideoInfo
        with app.app_context():
            return VideoInfo.query.filter_by(title=title).one().video_id

    return _upload


@pytest.fixture
def make_tag(admin_client):
    def _make(name):
        r = admin_client.post("/api/tags", json={"name": name})
        assert r.status_code == 201
        return r.get_json()["id"]
    return _make


@pytest.fixture
def member_id(admin_client, user_client):
    users = admin_client.get("/api/admin/users").get_json()["users"]
    return next(u["id"] for u in users if u["username"] == "member")


def clip_ctx(admin_client, video_id):
    return admin_client.get(CTX.format(video_id)).get_json()["clip"]


def test_admin_marks_links_unlinks_and_unmarks(admin_client, make_tag, member_id):
    tag = make_tag("alice")
    assert admin_client.get(PERSONS).get_json() == []

    r = admin_client.put(f"{PERSONS}/{tag}", json={})
    assert r.status_code == 200
    assert r.get_json()["name"] == "alice" and r.get_json()["user_id"] is None

    r = admin_client.put(f"{PERSONS}/{tag}", json={"user_id": member_id})
    assert r.get_json()["user_id"] == member_id and r.get_json()["username"] == "member"
    assert len(admin_client.get(PERSONS).get_json()) == 1

    assert admin_client.put(f"{PERSONS}/{tag}", json={"user_id": None}).get_json()["user_id"] is None

    assert admin_client.delete(f"{PERSONS}/{tag}").status_code == 204
    assert admin_client.get(PERSONS).get_json() == []
    assert admin_client.delete(f"{PERSONS}/{tag}").status_code == 404


def test_one_user_maps_to_one_person(admin_client, make_tag, member_id):
    a, b = make_tag("alice"), make_tag("bob")
    assert admin_client.put(f"{PERSONS}/{a}", json={"user_id": member_id}).status_code == 200
    assert admin_client.put(f"{PERSONS}/{b}", json={"user_id": member_id}).status_code == 409
    # re-saving the same link is fine, and marking a tag twice stays one Person
    assert admin_client.put(f"{PERSONS}/{a}", json={"user_id": member_id}).status_code == 200
    assert len(admin_client.get(PERSONS).get_json()) == 1


def test_unknown_tag_or_user_is_404(admin_client, make_tag):
    tag = make_tag("alice")
    assert admin_client.put(f"{PERSONS}/9999", json={}).status_code == 404
    assert admin_client.put(f"{PERSONS}/{tag}", json={"user_id": 9999}).status_code == 404


def test_non_admins_cannot_change_persons(app, client, user_client, make_tag):
    make_tag("alice")
    for c in (client, user_client):
        assert c.get(PERSONS).status_code in (401, 403)
        assert c.put(f"{PERSONS}/1", json={}).status_code in (401, 403)
        assert c.delete(f"{PERSONS}/1").status_code in (401, 403)


def test_context_flags_person_tags_and_recorder(admin_client, user_client, upload, make_tag, member_id):
    vid = upload(user_client, "by-member")
    alice, plain = make_tag("alice"), make_tag("loud")
    for t in (alice, plain):
        assert admin_client.post(f"/api/videos/{vid}/tags", json={"tag_id": t}).status_code in (200, 201)

    clip = clip_ctx(admin_client, vid)
    assert {t["name"]: t["person"] for t in clip["tags"]} == {"alice": False, "loud": False}
    assert clip["recorder"] is None

    admin_client.put(f"{PERSONS}/{alice}", json={"user_id": member_id})
    clip = clip_ctx(admin_client, vid)
    assert {t["name"]: t["person"] for t in clip["tags"]} == {"alice": True, "loud": False}
    assert clip["recorder"]["name"] == "alice"

    admin_client.put(f"{PERSONS}/{alice}", json={"user_id": None})
    assert clip_ctx(admin_client, vid)["recorder"] is None


def test_shared_uploader_has_no_recorder(admin_client, upload, make_tag, member_id):
    vid = upload(admin_client, "by-admin")
    tag = make_tag("alice")
    admin_client.put(f"{PERSONS}/{tag}", json={"user_id": member_id})
    assert clip_ctx(admin_client, vid)["recorder"] is None


def test_deleting_tag_removes_person(admin_client, make_tag, member_id):
    tag = make_tag("alice")
    admin_client.put(f"{PERSONS}/{tag}", json={"user_id": member_id})
    assert admin_client.delete(f"/api/tags/{tag}").status_code in (200, 204)
    assert admin_client.get(PERSONS).get_json() == []


def test_deleting_user_keeps_person_unlinked(admin_client, make_tag, member_id):
    tag = make_tag("alice")
    admin_client.put(f"{PERSONS}/{tag}", json={"user_id": member_id})
    assert admin_client.delete(f"/api/admin/users/{member_id}").status_code == 200
    persons = admin_client.get(PERSONS).get_json()
    assert [(p["name"], p["user_id"]) for p in persons] == [("alice", None)]


def test_person_tag_names_and_candidates(app, admin_client, user_client, upload, make_tag, member_id):
    from fireshare.models import Video
    from fireshare.persons import candidate_persons, person_tag_names

    vid = upload(user_client, "by-member")
    alice, bob, carol = make_tag("alice"), make_tag("bob"), make_tag("carol")
    make_tag("loud")
    for t in (alice, bob, carol):
        admin_client.put(f"{PERSONS}/{t}", json={"user_id": member_id if t == carol else None})
    admin_client.post(f"/api/videos/{vid}/tags", json={"tag_id": bob})

    with app.app_context():
        assert person_tag_names() == ["alice", "bob", "carol"]
        video = Video.query.filter_by(video_id=vid).one()
        # bob is tagged, carol is the Recorder, alice is neither
        assert [p.name for p in candidate_persons(video)] == ["bob", "carol"]

    admin_client.post(f"/api/videos/{vid}/tags", json={"tag_id": carol})
    with app.app_context():
        video = Video.query.filter_by(video_id=vid).one()
        assert [p.name for p in candidate_persons(video)] == ["bob", "carol"]  # recorder not duplicated


def test_no_persons_gives_no_candidates(app, admin_client, upload):
    from fireshare.models import Video
    from fireshare.persons import candidate_persons, person_tag_names

    vid = upload(admin_client, "plain")
    with app.app_context():
        assert person_tag_names() == []
        assert candidate_persons(Video.query.filter_by(video_id=vid).one()) == []
