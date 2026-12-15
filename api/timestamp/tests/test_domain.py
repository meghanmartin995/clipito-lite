"""Reglas del dominio: formato de la huella, límite diario y errores."""

import pytest

from api.timestamp.domain import (
    DAILY_LIMIT_PER_CLIENT,
    DAILY_LIMIT_PER_IP,
    DailyLimits,
    DailyUsage,
    TimestampCommand,
    TimestampError,
    allows,
    invalid_hash,
    limit_reached,
)

VALID = "0123456789abcdef" * 4


@pytest.mark.parametrize(
    "value",
    [
        VALID[:63],
        VALID + "0",
        "g" * 64,
        "0x" + "a" * 62,
        " " + "a" * 63,
        "",
        None,
        123,
        ["a" * 64],
        b"a" * 64,
    ],
)
def test_rejects_hash_not_64_hex(value):
    with pytest.raises(TimestampError) as caught:
        TimestampCommand.create(value, "c", "ip")
    assert caught.value.code == "INVALID_HASH"
    assert caught.value.kind == "VALIDATION"


def test_accepts_64_hex_and_keeps_the_32_bytes():
    command = TimestampCommand.create(VALID, "client", "1.2.3.4")
    assert command.digest == bytes.fromhex(VALID)
    assert len(command.digest) == 32
    assert (command.client_id, command.ip) == ("client", "1.2.3.4")


def test_uppercase_hash_gives_the_same_bytes():
    assert TimestampCommand.create(VALID.upper(), "c", "ip").digest == bytes.fromhex(
        VALID
    )


def test_error_factories_have_stable_code_and_kind():
    assert (invalid_hash().code, invalid_hash().kind) == ("INVALID_HASH", "VALIDATION")
    assert (limit_reached().code, limit_reached().kind) == (
        "LIMIT_REACHED",
        "RATE_LIMITED",
    )
    assert invalid_hash().message and limit_reached().message


def test_default_limits_are_50_per_client_and_50_per_ip():
    assert (DAILY_LIMIT_PER_CLIENT, DAILY_LIMIT_PER_IP) == (50, 50)
    assert DailyLimits() == DailyLimits(client=50, ip=50)


@pytest.mark.parametrize(
    ("usage", "expected"),
    [
        (DailyUsage(0, 0), True),
        (DailyUsage(49, 49), True),
        (DailyUsage(50, 0), False),
        (DailyUsage(0, 50), False),
        (DailyUsage(60, 60), False),
    ],
)
def test_allows_while_both_counters_are_under_the_limit(usage, expected):
    assert allows(usage, DailyLimits()) is expected
