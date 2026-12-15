"""El adaptador de Postgres con una base falsa; con `TEST_DATABASE_URL`, también contra una real."""

from __future__ import annotations

import os
import uuid

import psycopg
import pytest

from api.counters import CountersUnavailable, PostgresCounters
from api.counters.postgres import derive_key
from api.counters.tests.conftest import (
    SECRET,
    FakeDatabase,
    counters_on,
    operational_error,
)

DAY = "2026-12-15"
CLIENT = "3f2b8c1e-cliente-anonimo"
IP = "203.0.113.7"


def test_schema_is_created_once():
    db = FakeDatabase()
    counters = counters_on(db)
    counters.add(DAY, [("ask.ip", IP)])
    counters.read(DAY, [("ask.ip", IP)])
    assert db.schema_created == 1
    assert db.connections == 1


def test_neither_the_id_nor_the_ip_reach_the_database():
    db = FakeDatabase()
    counters = counters_on(db)
    items = [("ask.client", CLIENT), ("ask.ip", IP)]
    counters.add(DAY, items)
    counters.add_if_below(DAY, items, [10, 10])
    counters.read(DAY, items)
    written = repr(db.log) + repr(db.rows)
    assert CLIENT not in written
    assert IP not in written
    assert counters.hashed(IP) in written
    assert counters.read(DAY, items) == [2.0, 2.0]


def test_the_same_secret_gives_the_same_keys_and_another_does_not():
    assert counters_on(FakeDatabase()).hashed(IP) == counters_on(FakeDatabase()).hashed(IP)
    assert counters_on(FakeDatabase(), "otro").hashed(IP) != counters_on(FakeDatabase()).hashed(IP)
    with pytest.raises(ValueError):
        derive_key("")


def test_add_never_goes_below_zero():
    counters = counters_on(FakeDatabase())
    counters.add(DAY, [("convert.ip", IP)])
    counters.add(DAY, [("convert.ip", IP)], -3)
    assert counters.read(DAY, [("convert.ip", IP)]) == [0.0]


def test_add_if_below_stops_at_the_limit_and_counts_nothing():
    counters = counters_on(FakeDatabase())
    items = [("sign.client", CLIENT), ("sign.ip", IP)]
    assert counters.add_if_below(DAY, items, [2, 2]) is True
    assert counters.add_if_below(DAY, items, [2, 2]) is True
    assert counters.add_if_below(DAY, items, [2, 2]) is False
    assert counters.read(DAY, items) == [2.0, 2.0]


def test_a_new_day_deletes_older_days_and_keeps_months():
    db = FakeDatabase()
    counters = counters_on(db)
    counters.add(DAY, [("ask.ip", IP)])
    counters.add("2026-12", [("spend.usd", "app")], 0.25)
    counters.add("2026-12-16", [("ask.ip", IP)])
    assert {period for _, period, _ in db.rows} == {"2026-12-16", "2026-12"}


def test_a_failing_database_raises_counters_unavailable():
    db = FakeDatabase()
    db.fail = operational_error()
    with pytest.raises(CountersUnavailable):
        counters_on(db).read(DAY, [("ask.ip", IP)])


def test_a_stale_connection_is_opened_again_once():
    db = FakeDatabase()
    counters = counters_on(db)
    counters.add(DAY, [("ask.ip", IP)])

    class Stale:
        def __init__(self):
            self.closed = False

        def execute(self, *args):
            raise operational_error()

        def close(self):
            self.closed = True

    counters._connection = Stale()
    assert counters.read(DAY, [("ask.ip", IP)]) == [1.0]
    assert db.connections == 2


def test_ping_says_whether_the_database_answers():
    db = FakeDatabase()
    assert counters_on(db).ping() is True
    db.fail = operational_error()
    assert counters_on(db).ping() is False


REAL_URL = os.environ.get("TEST_DATABASE_URL")


@pytest.mark.skipif(not REAL_URL, reason="sin TEST_DATABASE_URL")
def test_real_postgres_keeps_counts_across_instances_and_locks():
    scope = f"test.{uuid.uuid4().hex[:8]}"
    first = PostgresCounters(REAL_URL, SECRET)
    assert first.add_if_below(DAY, [(scope, IP)], [2]) is True
    first.add("2026-12", [(f"{scope}.usd", "app")], 0.125)
    # Un reinicio: otra instancia, la misma base y el mismo secreto.
    second = PostgresCounters(REAL_URL, SECRET)
    assert second.read(DAY, [(scope, IP)]) == [1.0]
    assert second.add_if_below(DAY, [(scope, IP)], [2]) is True
    assert second.add_if_below(DAY, [(scope, IP)], [2]) is False
    assert second.read("2026-12", [(f"{scope}.usd", "app")]) == [0.125]
    with psycopg.connect(REAL_URL, autocommit=True) as connection:
        stored = connection.execute(
            "SELECT key FROM usage_counters WHERE scope = %s", [scope]
        ).fetchall()
        connection.execute("DELETE FROM usage_counters WHERE scope LIKE %s", [f"{scope}%"])
    assert stored == [(first.hashed(IP),)]


def test_forget_before_deletes_older_days_without_counting():
    db = FakeDatabase()
    counters = counters_on(db)
    counters.add(DAY, [("ask.ip", IP)])
    counters.add("2026-12", [("spend.usd", "app")], 0.5)
    counters.forget_before("2026-12-16")
    assert {period for _, period, _ in db.rows} == {"2026-12"}
