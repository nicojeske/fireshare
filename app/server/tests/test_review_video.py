"""The video a reviewer's tool downloads: `GET /api/clips/<id>/review-video` by API token. Its
second 0 is the Transcript's second 0, so a trimmed Clip is always served as the uncut original. It
answers API tokens only: in the browser the uncut original stays with edit rights."""
from itertools import combinations

import pytest

from conftest import bearer
from test_api_token_routes import give_clip_to
from test_library_video import derived, set_info, source_bytes
from test_review_right import REFUSED, account  # noqa: F401  (fixture)

URL = "/api/clips/{}/review-video"
NO_FILE = {"error": "There is no video file for this clip."}
COPIES = ("720p", "1080p", "480p")  # best first
COPY_SETS = [present for n in range(len(COPIES) + 1) for present in combinations(COPIES, n)]


def copy(app, vid, height, content=None):
    path = derived(app, vid) / f"{vid}-{height}.mp4"
    path.write_bytes(content if content is not None else f"copy {height} ".encode() * 100)
    return path.read_bytes()


def original_file(app, vid):
    links = app.config["PATHS"]["processed"] / "video_links"
    return next(links.glob(f"{vid}.*"))


@pytest.fixture
def reviewer(account):
    return account("reviewer", "upload").token


def set_private(admin_client, vid, private):
    assert admin_client.put(f"/api/video/details/{vid}", json={"private": private}).status_code == 201


@pytest.fixture
def vid(upload_clip, admin_client):
    """An admin's public Clip (uploads start out private here)."""
    vid = upload_clip("a")
    set_private(admin_client, vid, False)
    return vid


@pytest.mark.parametrize("present", COPY_SETS, ids=lambda present: "+".join(present) or "no copies")
def test_an_untrimmed_clip_is_served_as_its_720p_else_1080p_else_480p_copy_else_the_original(app, reviewer, vid,
                                                                                             present):
    made = {height: copy(app, vid, height) for height in present}
    response = reviewer.get(URL.format(vid))
    assert response.status_code == 200
    assert response.data == (made[present[0]] if present else source_bytes(app, vid))
    assert response.headers["Content-Type"] == "video/mp4"
    assert response.headers["Accept-Ranges"] == "bytes"


@pytest.mark.parametrize("present", COPY_SETS, ids=lambda present: "+".join(present) or "no copies")
def test_a_trimmed_clip_is_served_as_the_uncut_original(app, reviewer, vid, present):
    for height in present:
        copy(app, vid, height)
    set_info(app, vid, has_crop=True, start_time=0.2, end_time=0.8)
    derived(app, vid).joinpath(f"{vid}-cropped.mp4").write_bytes(b"cut")
    assert reviewer.get(URL.format(vid)).data == source_bytes(app, vid)


@pytest.mark.parametrize("trim", [{"start_time": 0.2}, {"end_time": 0.8}, {"start_time": 0.0}, {"has_crop": True}])
def test_any_sign_of_a_trim_serves_the_original(app, reviewer, vid, trim):
    """A trim that is saved but not yet cut has no `has_crop`."""
    copy(app, vid, "720p")
    set_info(app, vid, **trim)
    assert reviewer.get(URL.format(vid)).data == source_bytes(app, vid)


def test_a_clip_with_no_file_is_a_clear_404(app, reviewer, vid):
    original_file(app, vid).unlink()
    response = reviewer.get(URL.format(vid))
    assert response.status_code == 404 and response.get_json() == NO_FILE


def test_a_trimmed_clip_whose_original_is_gone_is_404_whatever_copies_remain(app, reviewer, vid):
    copy(app, vid, "720p")
    set_info(app, vid, has_crop=True, start_time=0.2)
    original_file(app, vid).unlink()
    response = reviewer.get(URL.format(vid))
    assert response.status_code == 404 and response.get_json() == NO_FILE


def test_a_range_is_answered_with_that_part(app, reviewer, vid):
    data = copy(app, vid, "720p")
    etag = reviewer.get(URL.format(vid)).headers["ETag"]
    for headers in ({"Range": "bytes=10-19"}, {"Range": "bytes=10-19", "If-Range": etag}):
        response = reviewer.get(URL.format(vid), headers=headers)
        assert response.status_code == 206
        assert response.data == data[10:20]
        assert response.headers["Content-Range"] == f"bytes 10-19/{len(data)}"
        assert response.headers["ETag"] == etag
    rest = reviewer.get(URL.format(vid), headers={"Range": "bytes=100-", "If-Range": etag})
    assert rest.status_code == 206 and rest.data == data[100:]


def better_copy_appears(app, vid):
    return copy(app, vid, "720p", b"a new 720p copy" * 10)


def copy_is_made_again(app, vid):
    return copy(app, vid, "1080p", b"made again" * 3)


def clip_is_trimmed(app, vid):
    set_info(app, vid, has_crop=True, start_time=0.2)
    return source_bytes(app, vid)


@pytest.mark.parametrize("change", [better_copy_appears, copy_is_made_again, clip_is_trimmed])
def test_an_outdated_etag_gets_the_whole_new_file(app, reviewer, vid, change):
    """A download that was interrupted and goes on after the served file changed."""
    copy(app, vid, "1080p")
    old = reviewer.get(URL.format(vid)).headers["ETag"]
    assert reviewer.get(URL.format(vid)).headers["ETag"] == old
    new = change(app, vid)
    for start in (10, 500):  # 500 lies past the end of the shorter new files
        response = reviewer.get(URL.format(vid), headers={"Range": f"bytes={start}-", "If-Range": old})
        assert response.status_code == 200
        assert response.data == new
        assert response.headers["ETag"] != old


def test_a_cached_file_that_is_still_current_is_not_sent_again(app, reviewer, vid):
    etag = reviewer.get(URL.format(vid)).headers["ETag"]
    response = reviewer.get(URL.format(vid), headers={"If-None-Match": etag})
    assert response.status_code == 304 and not response.data


def test_an_account_that_may_not_review_the_clip_gets_no_video(app, account, upload_clip, admin_client):
    public, private = upload_clip("a"), upload_clip("b")
    set_private(admin_client, public, False)
    set_private(admin_client, private, True)
    uploader, viewer = account("uploader", "upload"), account("viewer")
    assert uploader.token.get(URL.format(public)).status_code == 200
    for caller, vid in ((uploader.token, private), (viewer.token, public)):
        response = caller.get(URL.format(vid))
        assert response.status_code == 403 and response.get_json() == REFUSED
    give_clip_to(app, private, uploader.id)
    assert uploader.token.get(URL.format(private)).data == source_bytes(app, private)


def test_an_unknown_clip_is_404(reviewer):
    response = reviewer.get(URL.format("nosuchclip"))
    assert response.status_code == 404 and response.get_json() == {"error": "Clip not found."}


def test_a_media_password_does_not_block_a_reviewer(app, reviewer, vid):
    set_info(app, vid, password_hash="set")
    assert reviewer.get(URL.format(vid)).status_code == 200


def test_a_missing_or_bad_token_is_401(client, vid, mint):
    for headers in ({}, bearer("fsk_nope"), bearer(mint()["secret"])):  # the last is a library token
        response = client.get(URL.format(vid), headers=headers)
        assert response.status_code == 401


def test_a_signed_in_browser_without_a_token_is_401(account, admin_client, vid):
    for session in (account("uploader", "upload").session, admin_client):
        response = session.get(URL.format(vid))
        assert response.status_code == 401 and "token" in response.get_json()["error"]
