"""El límite de `/api/convert` se comprueba y se cuenta en una sola operación al empezar (#90)."""

import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from api.convert.application import ConvertDocument, ConvertError
from api.convert.domain import (
    DAILY_LIMIT_PER_CLIENT,
    ConvertCommand,
    DailyLimits,
    conversion_failed,
)
from api.convert.infrastructure.memory_usage import MemoryUsage
from api.convert.tests.conftest import PDF, FakeClock, FakeConverter, unavailable


def command(client="client-1", ip="1.1.1.1"):
    return ConvertCommand.create("carta.docx", b"contenido", client, ip)


class SlowConverter(FakeConverter):
    """Retiene cada conversión hasta que se suelta, para tenerlas a la vez en curso."""

    def __init__(self) -> None:
        super().__init__()
        self.release = threading.Event()
        self._lock = threading.Lock()

    def convert(self, content: bytes, extension: str) -> bytes:
        with self._lock:
            self.calls.append((content, extension))
        assert self.release.wait(5)
        return self.pdf


def test_parallel_conversions_take_one_slot():
    converter = SlowConverter()
    usage = MemoryUsage()
    clock = FakeClock()
    use_case = ConvertDocument(converter, usage, clock)
    limits = DailyLimits()
    for _ in range(DAILY_LIMIT_PER_CLIENT - 1):
        assert usage.try_acquire(clock.today(), "client-1", "9.9.9.9", limits)

    def attempt(n: int):
        try:
            return use_case.convert(command(ip=f"10.0.0.{n}"))
        except ConvertError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=10) as pool:
        futures = [pool.submit(attempt, n) for n in range(10)]
        # La que pasa espera en el conversor; las demás vuelven sin entrar.
        deadline = time.monotonic() + 5
        while sum(f.done() for f in futures) < 9 and time.monotonic() < deadline:
            time.sleep(0.01)
        in_flight = [f for f in futures if not f.done()]
        converter.release.set()
        results = [f.result() for f in futures]
    assert len(in_flight) == 1
    assert results.count(PDF) == 1
    assert results.count("LIMIT_REACHED") == 9
    assert len(converter.calls) == 1
    found = usage.find(clock.today(), "client-1", "9.9.9.9")
    assert found.client == DAILY_LIMIT_PER_CLIENT


def test_unavailable_gives_the_slot_back():
    usage = MemoryUsage()
    clock = FakeClock()
    limits = DailyLimits()
    for _ in range(DAILY_LIMIT_PER_CLIENT - 1):
        usage.try_acquire(clock.today(), "client-1", "9.9.9.9", limits)
    failing = ConvertDocument(FakeConverter(error=unavailable()), usage, clock)
    with pytest.raises(Exception, match="Gotenberg"):
        failing.convert(command())
    found = usage.find(clock.today(), "client-1", "1.1.1.1")
    assert (found.client, found.ip) == (DAILY_LIMIT_PER_CLIENT - 1, 0)
    working = ConvertDocument(FakeConverter(), usage, clock)
    assert working.convert(command()) == PDF


def test_rejected_file_counts():
    usage = MemoryUsage()
    clock = FakeClock()
    use_case = ConvertDocument(FakeConverter(error=conversion_failed()), usage, clock)
    with pytest.raises(ConvertError) as caught:
        use_case.convert(command())
    assert caught.value.code == "CONVERSION_FAILED"
    found = usage.find(clock.today(), "client-1", "1.1.1.1")
    assert (found.client, found.ip) == (1, 1)


def test_try_acquire_at_the_limit_does_not_count():
    usage = MemoryUsage()
    clock = FakeClock()
    limits = DailyLimits(client=1, ip=5)
    assert usage.try_acquire(clock.today(), "c", "ip", limits) is True
    assert usage.try_acquire(clock.today(), "c", "ip", limits) is False
    found = usage.find(clock.today(), "c", "ip")
    assert (found.client, found.ip) == (1, 1)


def test_release_after_the_day_changes_leaves_the_new_day_alone():
    usage = MemoryUsage()
    clock = FakeClock()
    limits = DailyLimits()
    yesterday = clock.today()
    usage.try_acquire(yesterday, "c", "ip", limits)
    clock.advance()
    usage.try_acquire(clock.today(), "c", "ip", limits)
    usage.release(yesterday, "c", "ip")
    found = usage.find(clock.today(), "c", "ip")
    assert (found.client, found.ip) == (1, 1)


def test_release_never_goes_below_zero():
    usage = MemoryUsage()
    clock = FakeClock()
    usage.release(clock.today(), "c", "ip")
    found = usage.find(clock.today(), "c", "ip")
    assert (found.client, found.ip) == (0, 0)
