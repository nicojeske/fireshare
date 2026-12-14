"""Harness smoke test: ingest a generated clip and read it back over HTTP."""


def test_uploaded_clip_is_listed_over_the_rest_api(admin_client, make_clip):
    clip = make_clip("smoke.mp4", duration=1.0)

    with clip.open("rb") as f:
        resp = admin_client.post("/api/upload", data={"file": (f, "smoke.mp4")},
                                 content_type="multipart/form-data")
    assert resp.status_code == 201

    videos = admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"]
    assert [v["info"]["title"] for v in videos] == ["smoke"]

    detail = admin_client.get(f"/api/video/details/{videos[0]['video_id']}").get_json()
    assert detail["info"]["title"] == "smoke"
    assert detail["info"]["duration"] > 0


def test_sessions_and_isolation(client, user_client, admin_client):
    assert client.get("/api/videos?sort=updated_at desc").status_code == 401
    assert user_client.get("/api/videos?sort=updated_at desc").get_json()["videos"] == []
    assert admin_client.get("/api/videos?sort=updated_at desc").get_json()["videos"] == []
