"""El límite se comprueba antes de Presidio y de la traza, y de forma atómica."""

from __future__ import annotations

import threading
from datetime import date

import pytest

from api.ask.application import ModelReply
from api.ask.domain import AskError, DailyLimits, DailyUsage

from .conftest import FakeModel, FixedUsage, command


def test_limited_request_has_no_mask_no_trace_and_counts_limited(harness):
    h = harness(usage=FixedUsage(DailyUsage(10, 0, 0, 20, 0)))
    with pytest.raises(AskError):
        h.use_case.answer(command())
    assert h.guards.masked_inputs == []
    assert h.tracer.traces == []
    assert h.metrics.outcomes == ["limited"]
    assert len(h.metrics.latencies) == 1


class _FillsUp(FixedUsage):
    """Libre en la primera lectura y lleno en las siguientes (CB-07)."""

    def __init__(self) -> None:
        super().__init__(DailyUsage(0, 0, 0, 0, 0))
        self.reads = 0

    def find(self, day: date, client_id: str, ip: str) -> DailyUsage:
        self.reads += 1
        if self.reads == 1:
            return DailyUsage(0, 0, 0, 0, 0)
        return DailyUsage(10, 10, 10, 20, 20)


def test_second_check_rejects_with_limited_trace(harness):
    usage = _FillsUp()
    h = harness(usage=usage, model=FakeModel(ModelReply(tool_calls=[])))
    with pytest.raises(AskError):
        h.use_case.answer(command())
    assert h.model.calls == []
    assert usage.recorded == [] and usage.questions == []
    assert [t.outcome for t in h.tracer.traces] == ["limited"]
    assert h.metrics.outcomes == ["limited"]


class _Barrier:
    """Hace que todas hagan la primera lectura antes de que ninguna registre."""

    def __init__(self, inner, parties: int) -> None:
        self.inner = inner
        self.barrier = threading.Barrier(parties, timeout=5)
        self.local = threading.local()

    def find(self, day, client_id, ip):
        usage = self.inner.find(day, client_id, ip)
        if not getattr(self.local, "waited", False):
            self.local.waited = True
            self.barrier.wait()
        return usage

    def record(self, day, client_id, ip):
        self.inner.record(day, client_id, ip)

    def record_question(self, day, client_id, ip):
        self.inner.record_question(day, client_id, ip)


def test_concurrent_requests_do_not_pass_the_limit(harness):
    from api.ask.infrastructure.memory_usage import MemoryUsage

    parties = 6
    usage = _Barrier(MemoryUsage(), parties)
    limits = DailyLimits(client=1, ip=1, app=1, questions=1)
    h = harness(usage=usage, limits=limits, model=FakeModel(ModelReply(tool_calls=[])))
    results: list[str] = []

    def call() -> None:
        try:
            h.use_case.answer(command())
            results.append("ok")
        except AskError:
            results.append("limited")

    threads = [threading.Thread(target=call) for _ in range(parties)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert results.count("ok") == 1
    assert results.count("limited") == parties - 1
    assert len(h.model.calls) == 1
