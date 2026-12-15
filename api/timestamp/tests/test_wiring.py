"""Raíz de composición: la URL de la autoridad sale de `TIMESTAMP_URL`."""

import pytest

from api.timestamp.infrastructure.rfc3161_authority import Rfc3161Authority
from api.timestamp.wiring import (
    DEFAULT_TIMESTAMP_URL,
    get_timestamp_hash,
    timestamp_url,
)


@pytest.fixture(autouse=True)
def fresh_cache():
    get_timestamp_hash.cache_clear()
    yield
    get_timestamp_hash.cache_clear()


def test_timestamp_url_default_and_override(monkeypatch):
    assert DEFAULT_TIMESTAMP_URL == "http://timestamp.digicert.com"
    monkeypatch.delenv("TIMESTAMP_URL", raising=False)
    assert timestamp_url() == DEFAULT_TIMESTAMP_URL
    monkeypatch.setenv("TIMESTAMP_URL", "")
    assert timestamp_url() == DEFAULT_TIMESTAMP_URL
    monkeypatch.setenv("TIMESTAMP_URL", "   ")
    assert timestamp_url() == DEFAULT_TIMESTAMP_URL
    monkeypatch.setenv("TIMESTAMP_URL", "http://tsa.example.test/ts")
    assert timestamp_url() == "http://tsa.example.test/ts"


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, DEFAULT_TIMESTAMP_URL),
        ("", DEFAULT_TIMESTAMP_URL),
        ("http://tsa.test/x", "http://tsa.test/x"),
    ],
)
def test_the_use_case_uses_that_url(monkeypatch, value, expected):
    if value is None:
        monkeypatch.delenv("TIMESTAMP_URL", raising=False)
    else:
        monkeypatch.setenv("TIMESTAMP_URL", value)
    authority = get_timestamp_hash()._authority
    assert isinstance(authority, Rfc3161Authority)
    assert authority._url == expected
