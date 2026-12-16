"""El caso de uso con un comprobador falso: cuándo se apunta el uso y qué se registra."""

from __future__ import annotations

import logging

import pytest

from api.cert_status.application import CertStatus, CertStatusCommand, CheckCertStatus
from api.cert_status.infrastructure.memory_usage import MemoryUsage
from api.cert_status.tests.conftest import NOT_AFTER, FakeClock

COMMAND = CertStatusCommand(b"0", None, "client-1", "203.0.113.7")


class FakeChecker:
    def __init__(self, usage: MemoryUsage, *, error: Exception | None = None) -> None:
        self.usage = usage
        self.error = error
        self.issuer_name = "AC PRUEBA Usuarios"
        self.seen_during_check: tuple[int, int] | None = None

    def check(self, leaf: bytes, issuer: bytes | None) -> CertStatus:
        found = self.usage.find(FakeClock().today(), "client-1", "203.0.113.7")
        self.seen_during_check = (found.client, found.ip)
        if self.error is not None:
            raise self.error
        return CertStatus("unknown", NOT_AFTER, self.issuer_name)


def _use_case(checker: FakeChecker) -> CheckCertStatus:
    return CheckCertStatus(checker, checker.usage, FakeClock())


def _usage(usage: MemoryUsage) -> tuple[int, int]:
    found = usage.find(FakeClock().today(), "client-1", "203.0.113.7")
    return found.client, found.ip


def test_usage_is_recorded_before_asking_the_issuer():
    checker = FakeChecker(MemoryUsage())
    _use_case(checker).check(COMMAND)
    assert checker.seen_during_check == (1, 1)
    assert _usage(checker.usage) == (1, 1)


def test_usage_counts_even_when_the_check_fails():
    checker = FakeChecker(MemoryUsage(), error=TimeoutError("plazo agotado"))
    with pytest.raises(TimeoutError):
        _use_case(checker).check(COMMAND)
    assert _usage(checker.usage) == (1, 1)


def test_control_characters_in_the_issuer_name_are_escaped(caplog):
    checker = FakeChecker(MemoryUsage())
    checker.issuer_name = "AC\nERROR falso\r\x1b[31m"
    with caplog.at_level(logging.INFO, logger="api.cert_status"):
        _use_case(checker).check(COMMAND)
    [record] = [r for r in caplog.records if r.name == "api.cert_status.application"]
    message = record.getMessage()
    assert "\n" not in message and "\r" not in message and "\x1b" not in message
    assert "AC\\nERROR falso\\r\\x1b[31m" in message


def test_a_very_long_issuer_name_is_cut(caplog):
    checker = FakeChecker(MemoryUsage())
    checker.issuer_name = "A" * 5000
    with caplog.at_level(logging.INFO, logger="api.cert_status"):
        _use_case(checker).check(COMMAND)
    assert "A" * 201 not in caplog.text
