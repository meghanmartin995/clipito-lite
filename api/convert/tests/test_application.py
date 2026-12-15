"""`ConvertDocument` con dobles en memoria de los puertos."""

import pytest

from api.convert.application import ConvertDocument, ConvertError
from api.convert.domain import ConvertCommand
from api.convert.infrastructure.memory_usage import MemoryUsage
from api.convert.tests.conftest import PDF, FakeClock, FakeConverter, unavailable


def command(client="client-1", ip="1.1.1.1"):
    return ConvertCommand.create("carta.docx", b"contenido", client, ip)


def build(converter=None):
    converter = converter or FakeConverter()
    usage = MemoryUsage()
    clock = FakeClock()
    return converter, usage, clock, ConvertDocument(converter, usage, clock)


def test_converts_and_counts():
    converter, usage, clock, use_case = build()
    assert use_case.convert(command()) == PDF
    assert converter.calls == [(b"contenido", "docx")]
    found = usage.find(clock.today(), "client-1", "1.1.1.1")
    assert (found.client, found.ip) == (1, 1)


def test_limit_per_client():
    converter, _, _, use_case = build()
    for n in range(20):
        use_case.convert(command(ip=f"10.0.0.{n}"))
    with pytest.raises(ConvertError) as caught:
        use_case.convert(command(ip="10.0.9.9"))
    assert caught.value.code == "LIMIT_REACHED"
    assert len(converter.calls) == 20


def test_limit_per_ip():
    converter, _, _, use_case = build()
    for n in range(20):
        use_case.convert(command(client=f"client-{n}"))
    with pytest.raises(ConvertError) as caught:
        use_case.convert(command(client="otro"))
    assert caught.value.code == "LIMIT_REACHED"
    assert len(converter.calls) == 20


def test_other_client_and_ip_are_not_limited():
    _, _, _, use_case = build()
    for _ in range(20):
        use_case.convert(command())
    assert use_case.convert(command(client="otro", ip="2.2.2.2")) == PDF


def test_failure_is_not_counted():
    _converter, usage, clock, use_case = build(FakeConverter(error=unavailable()))
    with pytest.raises(Exception, match="Gotenberg"):
        use_case.convert(command())
    found = usage.find(clock.today(), "client-1", "1.1.1.1")
    assert (found.client, found.ip) == (0, 0)


def test_counters_restart_the_next_day():
    _, _, clock, use_case = build()
    for _ in range(20):
        use_case.convert(command())
    clock.advance()
    assert use_case.convert(command()) == PDF
