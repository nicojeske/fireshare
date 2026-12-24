"""The queue of Clips awaiting review by API token, and the flag that says this server offers
it. Everything goes through HTTP; accounts hold exactly the permissions a test names."""
from test_api_token_routes import give_clip_to
from test_review_right import BATCH, QUEUE, REVIEWED, account, clip  # noqa: F401  (fixtures)


def entries(who):
    response = who.token.get(QUEUE)
    assert response.status_code == 200
    return response.get_json()


def test_the_queue_by_token_lists_what_the_account_may_review_longest_waiting_first(app, account, clip, upload_clip,
                                                                                    admin_client):
    first, second = clip("a"), clip("b")
    hidden = clip("c", private=True)
    upload_clip("d")  # Enrichment off: no Review state
    who = account("reviewer", "upload")
    assert [e["video_id"] for e in entries(who)] == [first, second]
    admin_client.put(REVIEWED.format(first))
    admin_client.delete(REVIEWED.format(first))  # waits from now again
    assert [e["video_id"] for e in entries(who)] == [second, first]
    give_clip_to(app, hidden, who.id)
    assert [e["video_id"] for e in entries(who)] == [second, hidden, first]


def test_a_queue_entry_says_whether_the_clip_is_the_callers_own_upload(app, account, clip):
    mine, theirs, nobodys = clip("a"), clip("b"), clip("c")
    who = account("reviewer", "upload")
    give_clip_to(app, mine, who.id)
    give_clip_to(app, nobodys, None)
    assert {e["video_id"]: e["own"] for e in entries(who)} == {mine: True, theirs: False, nobodys: False}
    assert {e["video_id"]: e["own"] for e in who.session.get(QUEUE).get_json()} == {
        mine: True, theirs: False, nobodys: False}


def test_the_queue_of_an_account_that_may_review_nothing_is_empty(account, clip):
    clip("a")
    assert entries(account("viewer")) == []


def test_a_missing_or_bad_token_gets_no_queue(client):
    for headers in ({}, {"Authorization": "Bearer fsk_nope"}, {"Authorization": "Bearer fsr_nope"}):
        assert client.get(QUEUE, headers=headers).status_code == 401


def test_the_batch_answer_says_that_a_token_may_read_the_queue(account, clip):
    vid = clip("a")
    who = account("viewer")
    for ids in ([], [vid], ["nosuchclip"]):
        assert who.token.post(BATCH, json={"video_ids": ids}).get_json()["token_queue"] is True
