"""Group Lore: admin editor endpoint and the library read endpoint."""
import pytest

ADMIN = "/api/admin/group-lore"
READ = "/api/library/group-lore"


def test_empty_lore_returns_empty_values(admin_client):
    resp = admin_client.get(READ)
    assert resp.status_code == 200
    assert resp.get_json() == {"note": "", "terms": [], "hash": ""}
    assert admin_client.get(ADMIN).get_json()["terms"] == []


def test_save_then_read_back(admin_client):
    resp = admin_client.put(ADMIN, json={"note": "# Lore\nBob is *Bobbo*", "terms": "Bobbo\n  Kek  \n\nBobbo\n"})
    assert resp.status_code == 200
    expected = {"note": "# Lore\nBob is *Bobbo*", "terms": ["Bobbo", "Kek"]}
    for url in (ADMIN, READ):
        data = admin_client.get(url).get_json()
        assert {k: data[k] for k in expected} == expected
        assert len(data["hash"]) == 64


def test_save_replaces_previous_version(admin_client):
    admin_client.put(ADMIN, json={"note": "old", "terms": "a\nb"})
    admin_client.put(ADMIN, json={"note": "new", "terms": "c"})
    data = admin_client.get(READ).get_json()
    assert data["note"] == "new" and data["terms"] == ["c"]


def test_hash_changes_with_note_or_terms_only(admin_client):
    def save(note, terms):
        admin_client.put(ADMIN, json={"note": note, "terms": terms})
        return admin_client.get(READ).get_json()["hash"]

    base = save("n", "a\nb")
    assert save("n", "a\nb") == base
    assert save("n", "a\nb\n\n") == base  # same terms after normalising
    assert save("n2", "a\nb") != base
    assert save("n", "a\nc") != base


def test_terms_may_be_sent_as_list(admin_client):
    admin_client.put(ADMIN, json={"note": "", "terms": ["x", " y "]})
    assert admin_client.get(READ).get_json()["terms"] == ["x", "y"]


def test_invalid_payload_rejected(admin_client):
    assert admin_client.put(ADMIN, json={"note": 5}).status_code == 400
    assert admin_client.put(ADMIN, json={"terms": [1]}).status_code == 400


@pytest.mark.parametrize("who,status", [("client", 401), ("user_client", 403)])
def test_non_admins_cannot_read_or_write(request, who, status, admin_client):
    admin_client.put(ADMIN, json={"note": "secret", "terms": "s"})
    c = request.getfixturevalue(who)
    assert c.get(READ).status_code == status
    assert c.get(ADMIN).status_code in (401, 403)
    assert c.put(ADMIN, json={"note": "x"}).status_code in (401, 403)
    assert admin_client.get(READ).get_json()["note"] == "secret"


def test_clip_context_does_not_contain_lore(admin_client, make_clip):
    admin_client.put(ADMIN, json={"note": "secretlore", "terms": "lorebit"})
    clip = make_clip("l.mp4")
    with clip.open("rb") as f:
        admin_client.post("/api/upload", data={"file": (f, "l.mp4")}, content_type="multipart/form-data")
    vid = admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"][0]["video_id"]
    body = admin_client.get(f"/api/library/clips/{vid}/context").get_data(as_text=True)
    assert "secretlore" not in body and "lorebit" not in body


def test_get_group_lore_function(app, admin_client):
    admin_client.put(ADMIN, json={"note": "n", "terms": "t1\nt2"})
    from fireshare.group_lore import get_group_lore
    with app.app_context():
        lore = get_group_lore()
    assert lore["note"] == "n" and lore["terms"] == ["t1", "t2"] and lore["hash"]
