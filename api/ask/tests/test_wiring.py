import logging
from datetime import date

import pytest

from api.ask import wiring
from api.ask.domain import DailyLimits, DailyUsage
from api.ask.infrastructure import langfuse_tracer
from api.ask.infrastructure.langfuse_tracer import NullTracer, build_tracer
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.infrastructure.prompts import PROMPT_VERSION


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


@pytest.mark.parametrize(
    ("environ", "expected"),
    [
        ({}, PROMPT_VERSION),
        ({"PROMPT_VERSION": ""}, PROMPT_VERSION),
        ({"PROMPT_VERSION": "v1"}, "v1"),
        ({"PROMPT_VERSION": "v2"}, "v2"),
    ],
)
def test_prompt_version_from_env(environ, expected, caplog):
    with caplog.at_level(logging.WARNING):
        assert wiring.prompt_version_from_env(environ) == expected
    assert caplog.records == []


def test_unknown_prompt_version_warns(caplog):
    with caplog.at_level(logging.WARNING):
        assert (
            wiring.prompt_version_from_env({"PROMPT_VERSION": "v9"}) == PROMPT_VERSION
        )
    assert "PROMPT_VERSION" in caplog.text


def test_default_prompt_version_is_v2_after_measuring():
    assert PROMPT_VERSION == "v2"


def test_limits_default_without_variables(caplog):
    with caplog.at_level(logging.WARNING):
        assert wiring.daily_limits_from_env({}) == DailyLimits(10, 10, 500)
    assert caplog.records == []


def test_limits_read_their_variables():
    environ = {
        "ASK_LIMIT_PER_CLIENT": "30",
        "ASK_LIMIT_PER_IP": " 40 ",
        "ASK_LIMIT_APP": "1000",
    }
    assert wiring.daily_limits_from_env(environ) == DailyLimits(30, 40, 1000)


@pytest.mark.parametrize(
    "name", ["ASK_LIMIT_PER_CLIENT", "ASK_LIMIT_PER_IP", "ASK_LIMIT_APP"]
)
@pytest.mark.parametrize("value", ["", "mucho", "0", "-5", "1.5"])
def test_invalid_limit_falls_back_to_default(name, value, caplog):
    with caplog.at_level(logging.WARNING):
        limits = wiring.daily_limits_from_env({name: value})
    assert limits == DailyLimits()
    if value:
        assert name in caplog.text
    else:
        assert caplog.records == []


def test_get_answer_ask_reads_limits_and_prompt_version(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("PROMPT_VERSION", "v2")
    monkeypatch.setenv("ASK_LIMIT_PER_CLIENT", "30")
    wiring.get_answer_ask.cache_clear()
    try:
        use_case = wiring.get_answer_ask()
        assert use_case._model.prompt_version == "v2"
        assert use_case._limits == DailyLimits(client=30)
    finally:
        wiring.get_answer_ask.cache_clear()


def test_model_without_key_is_free_ollama():
    from api.ask.infrastructure.ollama_model import OllamaModel

    model = wiring.model_from_env({"OLLAMA_URL": "http://ollama:11434"})
    assert isinstance(model, OllamaModel)


def test_model_with_key_is_claude_haiku_by_default():
    from api.ask.infrastructure.anthropic_model import HaikuModel

    model = wiring.model_from_env({"ANTHROPIC_API_KEY": "sk-test"})
    assert isinstance(model, HaikuModel)
    assert model._model == "claude-haiku-5-5"


def test_unknown_anthropic_model_falls_back_to_haiku(caplog):
    with caplog.at_level(logging.WARNING):
        model = wiring.model_from_env(
            {"ANTHROPIC_API_KEY": "sk-test", "ANTHROPIC_MODEL": "claude-opus-5-5"}
        )
    assert model._model == "claude-haiku-5-5"
    assert "ANTHROPIC_MODEL" in caplog.text
