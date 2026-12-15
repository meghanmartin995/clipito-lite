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
    assert spend.find(DECEMBER) == MonthlySpend(0.0)
    spend.record(DECEMBER, 0.25)
    spend.record(DECEMBER, 0.5)
    assert spend.find(DECEMBER).spent == pytest.approx(0.75)


def test_a_new_month_starts_at_zero():
    spend = MemorySpend()
    spend.record(DECEMBER, 9.5)
    assert spend.find(JANUARY) == MonthlySpend(0.0)


def test_exhausted_when_spent_reaches_the_budget():
    assert is_budget_exhausted(MonthlySpend(10.0), 10.0) is True
    assert is_budget_exhausted(MonthlySpend(9.99), 10.0) is False


def test_free_model_never_exhausts_the_budget():
    spend = MemorySpend()
    for _ in range(1000):
        spend.record(DECEMBER, 0.0)
    assert is_budget_exhausted(spend.find(DECEMBER), 10.0) is False
