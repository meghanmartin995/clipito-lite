"""`POST /api/timestamp` con la autoridad falsa y la app real."""

import base64
import logging

import pytest

from api.timestamp.application import TimestampUnavailable
from api.timestamp.domain import DAILY_LIMIT_PER_CLIENT
from api.timestamp.router import MAX_BODY_BYTES
from api.timestamp.tests.conftest import HASH, TOKEN, FakeAuthority, unavailable


def test_valid_hash_returns_token(setup):
    s = setup()
    response = s.post()
    assert response.status_code == 200
    assert response.json() == {"token": base64.b64encode(TOKEN).decode()}
    assert base64.b64decode(response.json()["token"]) == TOKEN
    assert response.headers["cache-control"] == "no-store"
    assert s.authority.calls == [bytes.fromhex(HASH)]
    found = s.usage.find(s.clock.today(), "client-1", "testclient")
    assert (found.client, found.ip) == (1, 1)


def test_uppercase_hash_reaches_the_authority_as_the_same_bytes(setup):
    s = setup()
    assert s.post({"hash": HASH.upper()}).status_code == 200
    assert s.authority.calls == [bytes.fromhex(HASH)]


@pytest.mark.parametrize(
    "body",
    [
        {"hash": "a" * 63},
        {"hash": "a" * 65},
        {"hash": "z" * 64},
        {"hash": "a" * 63 + "-"},
        {"hash": ""},
        {"hash": 123},
        {"hash": None},
        {"hash": ["a" * 64]},
        {},
        {"otro": HASH},
        [HASH],
        "texto",
    ],
)
def test_invalid_hash_is_422_without_authority(setup, body):
    s = setup()
    response = s.post(body)
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_hash"
    assert response.json()["detail"]
    assert s.authority.calls == []


def test_extra_fields_are_ignored_and_never_forwarded(setup):
    s = setup()
    assert s.post({"hash": HASH, "otro": "x"}).status_code == 200
    assert s.authority.calls == [bytes.fromhex(HASH)]


def test_malformed_json_is_422_without_authority(setup):
    s = setup()
    response = s.post(
        content=b'{"hash": ',
        headers={"X-Client-Id": "c", "Content-Type": "application/json"},
    )
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_hash"
    assert s.authority.calls == []


def test_empty_body_is_422(setup):
    s = setup()
    response = s.post(content=b"", headers={"X-Client-Id": "c"})
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_hash"


def test_body_over_1_kb_is_422_without_authority(setup):
    s = setup()
    big = b'{"hash": "%s", "x": "%s"}' % (HASH.encode(), b"y" * MAX_BODY_BYTES)
    response = s.post(
        content=big, headers={"X-Client-Id": "c", "Content-Type": "application/json"}
    )
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_hash"
    assert s.authority.calls == []


def test_declared_length_over_1_kb_is_rejected_before_reading(setup):
    s = setup()
    response = s.client.post(
        "/api/timestamp",
        content=b"{}",
        headers={"X-Client-Id": "c", "Content-Length": str(MAX_BODY_BYTES + 1)},
    )
    # h11 no deja enviar un Content-Length mayor que el cuerpo: vale cualquier rechazo sin sello.
    assert response.status_code in (400, 422)
    assert s.authority.calls == []


def test_body_without_content_length_is_cut_at_1_kb(setup):
    s = setup()

    def body():
        yield b'{"hash": "' + HASH.encode() + b'", "x": "'
        for _ in range(40):
            yield b"y" * 1024

    response = s.client.post(
        "/api/timestamp", content=body(), headers={"X-Client-Id": "c"}
    )
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_hash"
    assert s.authority.calls == []


def test_body_of_exactly_1_kb_is_read(setup):
    s = setup()
    head = b'{"hash":"' + HASH.encode() + b'","x":"'
    tail = b'"}'
    content = head + b"y" * (MAX_BODY_BYTES - len(head) - len(tail)) + tail
    assert len(content) == MAX_BODY_BYTES
    response = s.post(
        content=content,
        headers={"X-Client-Id": "c", "Content-Type": "application/json"},
    )
    assert response.status_code == 200


@pytest.mark.parametrize(
    "headers", [{}, {"X-Client-Id": ""}, {"X-Client-Id": "x" * 101}]
)
def test_missing_or_bad_client_id_is_a_validation_error(setup, headers):
    s = setup()
    response = s.post(headers=headers)
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], list)
    assert s.authority.calls == []


def test_client_id_of_100_characters_is_accepted(setup):
    s = setup()
    assert s.post(headers={"X-Client-Id": "x" * 100}).status_code == 200


def test_limit_reached_is_429(setup):
    s = setup()
    for _ in range(DAILY_LIMIT_PER_CLIENT):
        assert s.post().status_code == 200
    response = s.post()
    assert response.status_code == 429
    assert response.json()["error"] == "limit_reached"
    assert response.json()["detail"]
    assert len(s.authority.calls) == DAILY_LIMIT_PER_CLIENT


def test_limit_reached_tomorrow_is_lifted(setup):
    s = setup()
    for _ in range(DAILY_LIMIT_PER_CLIENT):
        s.post()
    assert s.post().status_code == 429
    s.clock.advance()
    assert s.post().status_code == 200


def test_unavailable_is_502(setup):
    s = setup(FakeAuthority(error=unavailable()))
    response = s.post()
    assert response.status_code == 502
    assert response.json() == {
        "detail": "La autoridad de sellado no responde",
        "error": "timestamp_unavailable",
    }
    found = s.usage.find(s.clock.today(), "client-1", "testclient")
    assert (found.client, found.ip) == (0, 0)


def test_unavailable_detail_does_not_leak_the_cause(setup):
    s = setup(FakeAuthority(error=TimestampUnavailable("https://u:p@host/secreto")))
    assert "secreto" not in s.post().text


def test_logs_hold_no_hash_or_token(setup, caplog):
    caplog.set_level(logging.DEBUG)
    s = setup()
    s.post()
    s.post({"hash": "a" * 63})
    logged = "\n".join(record.getMessage() for record in caplog.records)
    assert HASH not in logged
    assert base64.b64encode(TOKEN).decode() not in logged


def test_cors_accepts_the_headers_the_web_sends(setup):
    s = setup()
    response = s.client.options(
        "/api/timestamp",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-client-id",
        },
    )
    assert response.status_code == 200
    assert "x-client-id" in response.headers["access-control-allow-headers"].lower()
