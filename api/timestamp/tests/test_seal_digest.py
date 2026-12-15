"""`SealDigest` y `TokenTime`: sellan sin cupo y leen la hora del token, sin red."""

from datetime import UTC, datetime

import pytest

from api.timestamp import SealedDigest, TimestampUnavailable, seal_digest
from api.timestamp.application import SealDigest
from api.timestamp.domain import TimestampError
from api.timestamp.infrastructure.token_time import TokenTime
from api.timestamp.tests.conftest import (
    HASH,
    TOKEN,
    FakeAuthority,
    build_response,
    unavailable,
)
from api.timestamp.wiring import get_seal_digest, timestamp_authority_name

DIGEST = bytes.fromhex(HASH)


class FakeReader:
    def __init__(self) -> None:
        self.tokens: list[bytes] = []

    def generation_time(self, token: bytes) -> datetime:
        self.tokens.append(token)
        return datetime(2026, 12, 15, 9, 30, tzinfo=UTC)


def test_seal_digest_uses_no_quota():
    authority, reader = FakeAuthority(), FakeReader()
    use_case = SealDigest(authority, reader, "tsa.example.test")
    for _ in range(60):  # más que el cupo diario de 50
        sealed = use_case.seal(DIGEST)
    assert sealed == SealedDigest(TOKEN, datetime(2026, 12, 15, 9, 30, tzinfo=UTC), "tsa.example.test")
    assert len(authority.calls) == 60
    assert authority.calls[0] == DIGEST
    assert reader.tokens[0] == TOKEN


@pytest.mark.parametrize("digest", [b"", b"\x01" * 31, b"\x01" * 33])
def test_seal_digest_rejects_a_digest_that_is_not_sha256(digest):
    authority = FakeAuthority()
    with pytest.raises(TimestampError) as caught:
        SealDigest(authority, FakeReader(), "x").seal(digest)
    assert caught.value.code == "INVALID_HASH"
    assert authority.calls == []


def test_seal_digest_lets_the_authority_failure_go_up():
    with pytest.raises(TimestampUnavailable):
        SealDigest(FakeAuthority(error=unavailable()), FakeReader(), "x").seal(DIGEST)


def test_the_authority_name_is_the_host_of_the_url(monkeypatch):
    monkeypatch.setenv("TIMESTAMP_URL", "http://user:pw@tsa.example.test:8080/ts?x=1")
    assert timestamp_authority_name() == "tsa.example.test"
    monkeypatch.delenv("TIMESTAMP_URL")
    assert timestamp_authority_name() == "timestamp.digicert.com"


def test_seal_digest_function_builds_its_use_case_with_the_configured_authority(monkeypatch):
    get_seal_digest.cache_clear()
    monkeypatch.setenv("TIMESTAMP_URL", "http://tsa.example.test/ts")
    try:
        use_case = get_seal_digest()
        assert use_case._authority_name == "tsa.example.test"
        calls = []
        use_case._authority = FakeAuthority()
        use_case._authority.calls = calls
        use_case._reader = FakeReader()
        assert seal_digest(DIGEST).authority == "tsa.example.test"
        assert calls == [DIGEST]
    finally:
        get_seal_digest.cache_clear()


def token_of(response: bytes) -> bytes:
    from asn1crypto import tsp

    return tsp.TimeStampResp.load(response)["time_stamp_token"].dump()


def test_token_time_reads_gen_time():
    token = token_of(build_response(DIGEST, 1))
    assert TokenTime().generation_time(token) == datetime(2026, 12, 15, tzinfo=UTC)


@pytest.mark.parametrize("garbage", [b"", b"no es DER", TOKEN])
def test_token_time_rejects_what_is_not_a_timestamp_token(garbage):
    with pytest.raises(TimestampUnavailable):
        TokenTime().generation_time(garbage)
