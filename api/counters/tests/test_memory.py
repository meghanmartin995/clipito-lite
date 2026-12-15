"""Contadores en memoria: lo que usan local, los tests y la caída cuando la base falla."""

from __future__ import annotations

import threading

from api.counters import MemoryCounters

DAY = "2026-12-15"


def test_unknown_items_read_zero():
    assert MemoryCounters().read(DAY, [("ask.ip", "10.0.0.1")]) == [0.0]


def test_add_sums_and_never_goes_below_zero():
    counters = MemoryCounters()
    counters.add(DAY, [("convert.ip", "a"), ("convert.client", "b")])
    counters.add(DAY, [("convert.ip", "a")], 2)
    counters.add(DAY, [("convert.client", "b")], -5)
    assert counters.read(DAY, [("convert.ip", "a"), ("convert.client", "b")]) == [3.0, 0.0]


def test_add_if_below_counts_all_or_nothing():
    counters = MemoryCounters()
    items = [("sign.client", "c"), ("sign.ip", "i")]
    assert counters.add_if_below(DAY, items, [2, 1]) is True
    assert counters.add_if_below(DAY, items, [2, 1]) is False
    assert counters.read(DAY, items) == [1.0, 1.0]


def test_a_new_day_forgets_old_days_and_keeps_months():
    counters = MemoryCounters()
    counters.add(DAY, [("ask.ip", "i")])
    counters.add("2026-12", [("spend.usd", "app")], 0.5)
    counters.add("2026-12-16", [("ask.ip", "i")])
    assert counters.read(DAY, [("ask.ip", "i")]) == [0.0]
    assert counters.read("2026-12-16", [("ask.ip", "i")]) == [1.0]
    assert counters.read("2026-12", [("spend.usd", "app")]) == [0.5]


def test_concurrent_add_if_below_never_passes_the_limit():
    counters = MemoryCounters()
    allowed = []

    def take():
        allowed.append(counters.add_if_below(DAY, [("convert.ip", "i")], [20]))

    threads = [threading.Thread(target=take) for _ in range(50)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert allowed.count(True) == 20
    assert counters.read(DAY, [("convert.ip", "i")]) == [20.0]


def test_forget_before_drops_older_days_only():
    counters = MemoryCounters()
    counters.add(DAY, [("ask.ip", "i")])
    counters.add("2026-12", [("spend.usd", "app")], 0.5)
    counters.forget_before("2026-12-16")
    assert counters.read(DAY, [("ask.ip", "i")]) == [0.0]
    assert counters.read("2026-12", [("spend.usd", "app")]) == [0.5]
