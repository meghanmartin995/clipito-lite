import base64
import io
import itertools
import json
import urllib.error
from typing import ClassVar
from urllib.parse import parse_qs, urlparse

import pytest

from api.me import langfuse
from api.me.langfuse import LangfuseClient, LangfuseError, get_langfuse_client


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def reply(payload):
    return FakeResponse(json.dumps(payload).encode())


@pytest.fixture
def urlopen(monkeypatch):
    """Sustituye `urllib.request.urlopen`: guarda las peticiones y sirve las respuestas en cola."""

    class Recorder:
        requests: ClassVar[list] = []
        responses: ClassVar[list] = []

    def fake(request, timeout=None):
        Recorder.requests.append(request)
        response = Recorder.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response

    Recorder.requests = []
    Recorder.responses = []
    monkeypatch.setattr(langfuse.urllib.request, "urlopen", fake)
    return Recorder


def make():
    return LangfuseClient("https://lf.example.com/", "pk-test", "sk-test")


def test_list_trace_ids_follows_cursor_and_builds_requests(urlopen):
    urlopen.responses = [
        reply({"data": [{"traceId": "t1"}, {"traceId": "t2"}], "meta": {"cursor": "c2"}}),
        reply({"data": [{"traceId": "t3"}], "meta": {}}),
    ]
    assert make().list_trace_ids("abc") == ["t1", "t2", "t3"]
    first, second = urlopen.requests
    for request in (first, second):
        url = urlparse(request.full_url)
        assert f"{url.scheme}://{url.netloc}{url.path}" == "https://lf.example.com/api/public/v2/observations"
        query = parse_qs(url.query)
        assert query["userId"] == ["abc"]
        assert query["fields"] == ["core"]
        assert query["limit"] == ["1000"]
        assert request.get_method() == "GET"
        assert request.data is None
    assert "cursor" not in parse_qs(urlparse(first.full_url).query)
    assert parse_qs(urlparse(second.full_url).query)["cursor"] == ["c2"]
    expected = "Basic " + base64.b64encode(b"pk-test:sk-test").decode()
    assert first.get_header("Authorization") == expected


def test_user_id_is_url_encoded(urlopen):
    urlopen.responses = [reply({"data": [], "meta": {}})]
    make().list_trace_ids("a b&c=d")
    assert parse_qs(urlparse(urlopen.requests[0].full_url).query)["userId"] == ["a b&c=d"]


def test_empty_page_with_cursor_keeps_going(urlopen):
    urlopen.responses = [
        reply({"data": [], "meta": {"cursor": "c2"}}),
        reply({"data": [{"traceId": "t1"}], "meta": {"cursor": ""}}),
    ]
    assert make().list_trace_ids("abc") == ["t1"]
    assert len(urlopen.requests) == 2


def test_empty_result_makes_one_request(urlopen):
    urlopen.responses = [reply({"data": [], "meta": {}})]
    assert make().list_trace_ids("abc") == []
    assert len(urlopen.requests) == 1


def test_repeated_trace_ids_are_deduplicated_in_order(urlopen):
    urlopen.responses = [
        reply({"data": [{"traceId": "t2"}, {"traceId": "t1"}, {"traceId": "t2"}], "meta": {"cursor": "c2"}}),
        reply({"data": [{"traceId": "t1"}, {"traceId": "t3"}], "meta": {}}),
    ]
    assert make().list_trace_ids("abc") == ["t2", "t1", "t3"]


def test_delete_traces_sends_delete_with_trace_ids(urlopen):
    urlopen.responses = [reply({})]
    make().delete_traces(["t1", "t2"])
    (request,) = urlopen.requests
    assert request.get_method() == "DELETE"
    assert request.full_url == "https://lf.example.com/api/public/traces"
    assert json.loads(request.data) == {"traceIds": ["t1", "t2"]}
    assert request.get_header("Authorization").startswith("Basic ")
    assert request.get_header("Content-type") == "application/json"


def test_delete_traces_batches(urlopen):
    ids = [f"t{i}" for i in range(langfuse.BATCH_SIZE + 1)]
    urlopen.responses = [FakeResponse(b""), FakeResponse(b"")]
    make().delete_traces(ids)
    sent = [json.loads(request.data)["traceIds"] for request in urlopen.requests]
    assert [len(batch) for batch in sent] == [langfuse.BATCH_SIZE, 1]
    assert list(itertools.chain.from_iterable(sent)) == ids


def test_delete_with_no_traces_makes_no_request(urlopen):
    make().delete_traces([])
    assert urlopen.requests == []


def test_http_error_becomes_langfuse_error_without_secrets(urlopen):
    urlopen.responses = [urllib.error.HTTPError("https://x", 401, "no", {}, None)]
    with pytest.raises(LangfuseError) as caught:
        make().list_trace_ids("abc")
    assert "401" in str(caught.value)
    assert "sk-test" not in str(caught.value)


def test_network_error_becomes_langfuse_error(urlopen):
    urlopen.responses = [urllib.error.URLError("caído")]
    with pytest.raises(LangfuseError):
        make().delete_traces(["t1"])


def test_timeout_becomes_langfuse_error(urlopen):
    urlopen.responses = [TimeoutError()]
    with pytest.raises(LangfuseError):
        make().delete_traces(["t1"])


def test_invalid_json_becomes_langfuse_error(urlopen):
    urlopen.responses = [FakeResponse(b"<html>")]
    with pytest.raises(LangfuseError):
        make().list_trace_ids("abc")


def test_client_from_environment(monkeypatch):
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk-test")
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-test")
    assert isinstance(get_langfuse_client(), LangfuseClient)
    monkeypatch.setenv("LANGFUSE_HOST", "http://localhost:3000/")
    assert get_langfuse_client()._host == "http://localhost:3000"
