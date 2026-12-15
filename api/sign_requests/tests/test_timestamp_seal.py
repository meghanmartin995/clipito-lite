"""Adaptador `TimestampSeal`: traduce `SealedDigest` a `Stamp` y corta a los 10 s, sin red."""

import threading
from datetime import UTC, datetime

import pytest

from api.sign_requests.application import Stamp
from api.sign_requests.infrastructure.timestamp_seal import (
    DEADLINE_SECONDS,
    TimestampSeal,
)
from api.timestamp import SealedDigest, TimestampUnavailable

SEALED = SealedDigest(b"token", datetime(2026, 12, 15, tzinfo=UTC), "tsa.example.test")


def test_the_deadline_is_ten_seconds():
    assert DEADLINE_SECONDS == 10.0
    assert TimestampSeal()._deadline == 10.0


def test_returns_a_stamp_and_passes_only_the_digest():
    received = []

    def seal(digest):
        received.append(digest)
        return SEALED

    stamp = TimestampSeal(seal).seal(b"\x01" * 32)
    assert stamp == Stamp(b"token", SEALED.time, "tsa.example.test")
    assert received == [b"\x01" * 32]


def test_an_authority_error_goes_up():
    def seal(digest):
        raise TimestampUnavailable("no responde")

    with pytest.raises(TimestampUnavailable):
        TimestampSeal(seal).seal(b"\x01" * 32)


def test_gives_up_after_the_deadline():
    release = threading.Event()

    def slow(digest):
        release.wait(5)
        return SEALED

    try:
        with pytest.raises(TimestampUnavailable):
            TimestampSeal(slow, deadline=0.05).seal(b"\x01" * 32)
    finally:
        release.set()
