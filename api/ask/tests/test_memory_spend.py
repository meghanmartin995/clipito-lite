from datetime import date

import pytest

from api.ask.domain import MonthlySpend, is_budget_exhausted, month_of
from api.ask.infrastructure.memory_spend import MemorySpend

DECEMBER = date(2026, 12, 1)
JANUARY = date(2027, 1, 1)


def test_month_of_is_the_first_day():
    assert month_of(date(2026, 12, 14)) == DECEMBER


def test_starts_at_zero_and_adds_costs():
    spend = MemorySpend()
    assert spend.find(DECEMBER) == MonthlySpend(0.0, False)
    spend.record(DECEMBER, 0.25)
    spend.record(DECEMBER, 0.5)
    assert spend.find(DECEMBER).spent == pytest.approx(0.75)


def test_mark_exhausted_sticks_until_the_month_changes():
    spend = MemorySpend()
    spend.mark_exhausted(DECEMBER)
    assert spend.find(DECEMBER).exhausted is True
    assert spend.find(JANUARY) == MonthlySpend(0.0, False)


def test_exhausted_when_spent_reaches_the_budget_or_is_marked():
    assert is_budget_exhausted(MonthlySpend(10.0, False), 10.0) is True
    assert is_budget_exhausted(MonthlySpend(9.99, False), 10.0) is False
    assert is_budget_exhausted(MonthlySpend(0.0, True), 10.0) is True


def test_free_model_never_exhausts_the_budget():
    spend = MemorySpend()
    for _ in range(1000):
        spend.record(DECEMBER, 0.0)
    assert is_budget_exhausted(spend.find(DECEMBER), 10.0) is False
