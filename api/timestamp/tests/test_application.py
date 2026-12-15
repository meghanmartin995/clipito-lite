"""Caso de uso con dobles de la autoridad, el uso y el reloj."""

import pytest

from api.timestamp.application import TimestampHash, TimestampUnavailable
from api.timestamp.domain import DailyLimits, TimestampCommand, TimestampError
from api.timestamp.infrastructure.memory_usage import MemoryUsage
from api.timestamp.tests.conftest import (
    HASH,
    TOKEN,
    FakeAuthority,
    FakeClock,
    unavailable,
)


def command(client="client-1", ip="1.1.1.1"):
    return TimestampCommand.create(HASH, client, ip)


def build(authority=None, limits=None):
    authority = authority or FakeAuthority()
    usage, clock = MemoryUsage(), FakeClock()
    return TimestampHash(authority, usage, clock, limits), authority, usage, clock


def test_records_usage_after_token():
    use_case, authority, usage, clock = build()
    assert use_case.timestamp(command()) == TOKEN
    assert authority.calls == [bytes.fromhex(HASH)]
    found = usage.find(clock.today(), "client-1", "1.1.1.1")
    assert (found.client, found.ip) == (1, 1)


def test_limit_per_client_and_per_ip():
    use_case, authority, _, _ = build(limits=DailyLimits(client=2, ip=3))
    use_case.timestamp(command("a", "ip-1"))
    use_case.timestamp(command("a", "ip-2"))
    with pytest.raises(TimestampError) as per_client:  # el cliente «a» ya tiene 2
        use_case.timestamp(command("a", "ip-3"))
    assert per_client.value.code == "LIMIT_REACHED"
    use_case.timestamp(command("b", "ip-1"))  # ip-1: 2 de 3
    use_case.timestamp(command("c", "ip-1"))  # ip-1: 3 de 3
    with pytest.raises(TimestampError) as per_ip:
        use_case.timestamp(command("d", "ip-1"))
    assert per_ip.value.code == "LIMIT_REACHED"
    assert len(authority.calls) == 4  # los rechazados no llegan a la autoridad


def test_default_limit_is_50():
    use_case, authority, _, _ = build()
    for _ in range(50):
        use_case.timestamp(command())
    with pytest.raises(TimestampError):
        use_case.timestamp(command())
    assert len(authority.calls) == 50


def test_failure_does_not_count():
    use_case, authority, usage, clock = build(FakeAuthority(error=unavailable()))
    with pytest.raises(TimestampUnavailable):
        use_case.timestamp(command())
    assert authority.calls == [bytes.fromhex(HASH)]
    found = usage.find(clock.today(), "client-1", "1.1.1.1")
    assert (found.client, found.ip) == (0, 0)


def test_the_count_starts_again_the_next_day():
    use_case, _, _, clock = build(limits=DailyLimits(client=1, ip=1))
    use_case.timestamp(command())
    with pytest.raises(TimestampError):
        use_case.timestamp(command())
    clock.advance()
    assert use_case.timestamp(command()) == TOKEN
