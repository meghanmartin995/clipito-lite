"""Si la base falla, se cuenta en memoria y el log lo dice sin datos de la petición."""

from __future__ import annotations

import logging

from api.counters import FallbackCounters, MemoryCounters
from api.counters.tests.conftest import FakeDatabase, counters_on, operational_error

DAY = "2026-12-15"
IP = "203.0.113.7"


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def test_a_failing_database_falls_back_to_memory_and_logs_without_data(caplog):
    db = FakeDatabase()
    clock = Clock()
    counters = FallbackCounters(counters_on(db), MemoryCounters(), clock=clock)
    db.fail = operational_error()
    with caplog.at_level(logging.WARNING):
        assert counters.add_if_below(DAY, [("convert.ip", IP)], [1]) is True
        assert counters.add_if_below(DAY, [("convert.ip", IP)], [1]) is False
    assert counters.kind == "memory"
    assert [r.levelno for r in caplog.records] == [logging.WARNING]
    assert IP not in caplog.text
    assert "convert.ip" not in caplog.text


def test_the_database_is_not_retried_during_the_pause_and_is_after_it():
    db = FakeDatabase()
    clock = Clock()
    counters = FallbackCounters(counters_on(db), MemoryCounters(), clock=clock, pause=60)
    db.fail = operational_error()
    counters.add(DAY, [("ask.ip", IP)])
    db.fail = None
    clock.now = 30
    counters.add(DAY, [("ask.ip", IP)])
    assert db.rows == {}
    clock.now = 61
    counters.add(DAY, [("ask.ip", IP)])
    assert list(db.rows.values()) == [1.0]
    assert counters.kind == "postgres"


def test_ping_ends_the_pause_when_the_database_answers():
    db = FakeDatabase()
    clock = Clock()
    counters = FallbackCounters(counters_on(db), MemoryCounters(), clock=clock)
    db.fail = operational_error()
    counters.read(DAY, [("ask.ip", IP)])
    assert counters.ping() is False
    db.fail = None
    assert counters.ping() is True
    assert counters.kind == "postgres"
