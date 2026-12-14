from datetime import date

from api.ask import wiring
from api.ask.domain import DailyUsage
from api.ask.infrastructure import langfuse_tracer
from api.ask.infrastructure.langfuse_tracer import NullTracer, build_tracer
from api.ask.infrastructure.memory_usage import MemoryUsage


def test_null_tracer_without_langfuse_keys(monkeypatch):
    def boom(*args, **kwargs):
        raise AssertionError("no debe crear el cliente de Langfuse")

    monkeypatch.setattr(langfuse_tracer, "Langfuse", boom)
    assert isinstance(build_tracer(None, None, None), NullTracer)
    assert isinstance(build_tracer("pk", None, "https://eu"), NullTracer)
    assert isinstance(build_tracer(None, "sk", None), NullTracer)
    assert isinstance(build_tracer("", "", ""), NullTracer)


def test_langfuse_tracer_with_both_keys(monkeypatch):
    created = {}

    class FakeLangfuse:
        def __init__(self, **kwargs):
            created.update(kwargs)

    monkeypatch.setattr(langfuse_tracer, "Langfuse", FakeLangfuse)
    tracer = build_tracer("pk", "sk", "https://cloud.langfuse.example")
    assert isinstance(tracer, langfuse_tracer.LangfuseTracer)
    assert created == {
        "public_key": "pk",
        "secret_key": "sk",
        "host": "https://cloud.langfuse.example",
    }


def test_get_answer_ask_starts_without_any_key(monkeypatch):
    for name in ("ANTHROPIC_API_KEY", "LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"):
        monkeypatch.delenv(name, raising=False)
    wiring.get_answer_ask.cache_clear()
    try:
        use_case = wiring.get_answer_ask()
        assert isinstance(use_case._tracer, NullTracer)
        assert wiring.get_answer_ask() is use_case
    finally:
        wiring.get_answer_ask.cache_clear()


def test_memory_usage_counts_and_rolls_the_day():
    usage = MemoryUsage()
    today, tomorrow = date(2026, 12, 14), date(2026, 12, 15)
    usage.record(today, "a", "1")
    usage.record(today, "a", "2")
    usage.record(today, "b", "1")
    assert usage.find(today, "a", "1") == DailyUsage(2, 2, 3)
    assert usage.find(tomorrow, "a", "1") == DailyUsage(0, 0, 0)
