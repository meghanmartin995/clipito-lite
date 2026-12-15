"""Los límites del día y el gasto del mes siguen tras un reinicio cuando viven en Postgres.

Un reinicio es otra instancia de los adaptadores sobre la misma base (falsa) y el mismo secreto.
"""

from __future__ import annotations

from datetime import date

import pytest

from api.ask.domain import DailyLimits as AskLimits
from api.ask.domain import MonthlySpend, is_budget_exhausted
from api.ask.infrastructure.counter_usage import CounterSpend, CounterUsage
from api.ask.tests.conftest import FakeModel as AskModel
from api.ask.tests.conftest import Harness, command, reply
from api.convert.application import ConvertDocument, ConverterUnavailable
from api.convert.domain import ConvertCommand
from api.convert.domain import DailyLimits as ConvertLimits
from api.convert.infrastructure.counter_usage import CounterUsage as ConvertUsage
from api.convert.tests.conftest import FakeClock as ConvertClock
from api.convert.tests.conftest import FakeConverter
from api.counters import MemoryCounters
from api.counters.tests.conftest import FakeDatabase, counters_on
from api.sign_requests.infrastructure.counter_limit import CounterCreationLimit
from api.timestamp.infrastructure.counter_usage import CounterUsage as TimestampUsage

TODAY = date(2026, 12, 14)
DECEMBER = date(2026, 12, 1)


def ask_harness(db: FakeDatabase, **overrides):
    counters = counters_on(db)
    return Harness(
        usage=CounterUsage(counters),
        spend=CounterSpend(counters),
        budget=10.0,
        limits=AskLimits(client=2, ip=10, app=500, questions=0),
        **overrides,
    )


def test_ask_daily_limit_survives_a_restart():
    db = FakeDatabase()
    before = ask_harness(db, model=AskModel(reply(("fill", {}))))
    before.use_case.answer(command())
    before.use_case.answer(command())
    after = ask_harness(db, model=AskModel(reply(("fill", {}))))
    with pytest.raises(Exception) as caught:
        after.use_case.answer(command())
    assert caught.value.code == "LIMIT_REACHED"
    assert after.usage.find(TODAY, "client-1", "10.0.0.1").client == 2


def test_ask_monthly_spend_survives_a_restart():
    db = FakeDatabase()
    before = ask_harness(db, model=AskModel(reply(("fill", {}), cost=0.25)))
    before.use_case.answer(command())
    after = CounterSpend(counters_on(db))
    assert after.find(DECEMBER).spent == pytest.approx(0.25)
    after.mark_exhausted(DECEMBER)
    assert CounterSpend(counters_on(db)).find(DECEMBER) == MonthlySpend(0.25, True)
    assert is_budget_exhausted(CounterSpend(counters_on(db)).find(DECEMBER), 10.0)


def test_ask_questions_and_own_key_count_apart():
    counters = MemoryCounters()
    server, own = CounterUsage(counters), CounterUsage(counters, prefix="ask_own")
    server.record(TODAY, "c", "i")
    server.record_question(TODAY, "c", "i")
    own.record(TODAY, "c", "i")
    usage = server.find(TODAY, "c", "i")
    assert (usage.client, usage.ip, usage.app) == (1, 1, 2)
    assert (usage.client_questions, usage.ip_questions) == (1, 1)
    assert own.find(TODAY, "c", "i").client == 1


def test_convert_limit_survives_a_restart_and_release_gives_back():
    db = FakeDatabase()
    limits = ConvertLimits(client=2, ip=2)
    clock = ConvertClock()
    use_case = ConvertDocument(FakeConverter(), ConvertUsage(counters_on(db)), clock, limits)
    doc = ConvertCommand.create("carta.txt", b"hola", "c", "i")
    use_case.convert(doc)
    failing = ConvertDocument(
        FakeConverter(error=ConverterUnavailable("dormido")),
        ConvertUsage(counters_on(db)),
        clock,
        limits,
    )
    with pytest.raises(ConverterUnavailable):
        failing.convert(doc)
    restarted = ConvertDocument(FakeConverter(), ConvertUsage(counters_on(db)), clock, limits)
    restarted.convert(doc)
    with pytest.raises(Exception) as caught:
        restarted.convert(doc)
    assert caught.value.code == "LIMIT_REACHED"


def test_timestamp_and_sign_limits_survive_a_restart():
    db = FakeDatabase()
    TimestampUsage(counters_on(db)).record(TODAY, "c", "i")
    assert TimestampUsage(counters_on(db)).find(TODAY, "c", "i").client == 1
    assert CounterCreationLimit(counters_on(db), 1).allow(TODAY, "hash", "i") is True
    assert CounterCreationLimit(counters_on(db), 1).allow(TODAY, "hash", "i") is False
    assert CounterCreationLimit(counters_on(db), 1).allow(TODAY, "otro", "j") is True
