"""POST /api/voices/identify: which Person speaks in each excerpt. Only the embedder is
faked (no torch); the route keeps nothing."""
import io
import json
import math
import wave
from pathlib import Path

import pytest

from conftest import bearer
from test_api_token_routes import make_user
from fireshare import db
from fireshare.enrichment.models import EnrichmentStep
from fireshare.speakers import SEED, Speaker, VoiceSample

URL = "/api/voices/identify"


def unit(cos):
    return [cos, math.sqrt(1 - cos * cos), 0.0, 0.0]


def wav_bytes(seconds=2.0, rate=16000):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes(b"\x00\x00" * int(seconds * rate))
    return buf.getvalue()


def post(client, excerpts, audio=None, headers=None, raw_excerpts=None):
    data = {"audio": (io.BytesIO(audio if audio is not None else wav_bytes()), "x.wav"),
            "excerpts": raw_excerpts if raw_excerpts is not None else json.dumps(excerpts)}
    return client.post(URL, data=data, headers=headers, content_type="multipart/form-data")


def ex(i, start=0.0, end=1.0):
    return {"id": i, "startS": start, "endS": end}


@pytest.fixture
def seed_voice(app):
    def seed(person_id, embedding):
        with app.app_context():
            db.session.add(VoiceSample(person_id=person_id, embedding=embedding, origin=SEED))
            db.session.commit()
    return seed


@pytest.fixture
def editor(app):
    """Token of an account with no permissions at all (no upload, no edit)."""
    return bearer(make_user(app, "nobody", [])[1])


def test_401_without_token_or_session(client):
    assert post(client, [ex("a")]).status_code == 401


def test_session_and_token_without_upload_permission_are_accepted(user_client, client, editor, person, seed_voice):
    ana = person("ana")
    seed_voice(ana["id"], [1, 0, 0, 0])
    for c, h in ((user_client, None), (client, editor)):
        resp = post(c, [ex("a")], headers=h)
        assert resp.status_code == 200, resp.get_data(as_text=True)


def test_matches_in_request_order_with_name_tag_and_score(client, editor, person, seed_voice, embedder):
    ana, ben = person("ana"), person("ben")
    seed_voice(ana["id"], [1, 0, 0, 0])
    seed_voice(ben["id"], [0, 1, 0, 0])
    embedder.vectors = {"0": [0.1, 0.9, 0, 0], "1": [0.9, 0.1, 0, 0]}
    resp = post(client, [ex("z", 0, 1), ex("a", 1, 2)], headers=editor)
    out = resp.get_json()["excerpts"]
    assert [e["id"] for e in out] == ["z", "a"]
    assert out[0]["match"]["name"] == "ben" and out[0]["match"]["personId"] == ben["id"]
    assert out[0]["match"]["tagId"] == ben["tag"]
    assert out[1]["match"]["name"] == "ana"
    assert out[1]["match"]["score"] == pytest.approx(0.994, abs=0.001)
    assert embedder.calls[0]["spans"] == {"0": [(0.0, 1.0)], "1": [(1.0, 2.0)]}


def test_cutoff_is_035(client, editor, person, seed_voice, embedder):
    ana = person("ana")
    seed_voice(ana["id"], [1, 0, 0, 0])
    embedder.vectors = {"0": unit(0.36), "1": unit(0.34)}
    out = post(client, [ex("hi"), ex("lo")], headers=editor).get_json()["excerpts"]
    assert out[0]["match"]["name"] == "ana" and out[0]["match"]["score"] == 0.36
    assert out[1]["match"] is None


def test_no_profiles_means_every_match_is_null(client, editor):
    out = post(client, [ex("a"), ex("b")], headers=editor).get_json()["excerpts"]
    assert out == [{"id": "a", "match": None}, {"id": "b", "match": None}]


def test_centroid_spans_all_samples_of_a_person(client, editor, person, seed_voice, embedder):
    ana = person("ana")
    seed_voice(ana["id"], [1, 0, 0, 0])
    seed_voice(ana["id"], [0, 1, 0, 0])
    embedder.vectors = {"0": [1, 1, 0, 0]}
    m = post(client, [ex("a")], headers=editor).get_json()["excerpts"][0]["match"]
    assert m["score"] == 1.0


@pytest.mark.parametrize("raw", ["not json", "{}", "[]", '[{"id": "a"}]', '[{"id": "a", "startS": 1, "endS": 1}]',
                                 '[{"id": "a", "startS": "x", "endS": 1}]'])
def test_400_for_malformed_excerpts(client, editor, raw):
    assert post(client, None, headers=editor, raw_excerpts=raw).status_code == 400


def test_400_for_excerpt_outside_audio_and_bad_audio(client, editor):
    assert post(client, [ex("a", 1.5, 2.5)], headers=editor).status_code == 400
    assert post(client, [ex("a", -1, 1)], headers=editor).status_code == 400
    assert post(client, [ex("a")], audio=b"not a wav", headers=editor).status_code == 400
    assert post(client, [ex("a")], audio=wav_bytes(rate=8000), headers=editor).status_code == 400
    assert client.post(URL, data={"excerpts": "[]"}, headers=editor).status_code == 400


def test_413_over_the_cap(client, editor, monkeypatch):
    from fireshare.speakers import identify
    monkeypatch.setattr(identify, "MAX_AUDIO_S", 1.0)
    assert post(client, [ex("a")], headers=editor).status_code == 413


def test_503_without_the_embedder(client, editor, embedder, person, seed_voice):
    seed_voice(person("ana")["id"], [1, 0, 0, 0])
    from fireshare.enrichment.steps.embed import EmbedderUnavailable

    def boom(*a):
        raise EmbedderUnavailable("no torch")
    embedder.embed = boom
    assert post(client, [ex("a")], headers=editor).status_code == 503


def test_keeps_nothing(app, client, editor, person, seed_voice, embedder, tmp_path):
    ana = person("ana")
    seed_voice(ana["id"], [1, 0, 0, 0])
    assert post(client, [ex("a")], headers=editor).status_code == 200
    assert Path(embedder.calls[0]["wav_path"]).exists() is False
    with app.app_context():
        assert Speaker.query.count() == 0
        assert VoiceSample.query.count() == 1
        assert EnrichmentStep.query.count() == 0
