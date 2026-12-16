import logging
import sys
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
            wiring.prompt_version_from_env({"PROMPT_VERSION": "v99"}) == PROMPT_VERSION
        )
    assert "PROMPT_VERSION" in caplog.text


def test_default_prompt_version_is_v9():
    assert PROMPT_VERSION == "v9"


def test_memory_usage_counts_questions_apart():
    usage = MemoryUsage()
    today, tomorrow = date(2026, 12, 14), date(2026, 12, 15)
    usage.record_question(today, "a", "1")
    usage.record_question(today, "a", "2")
    usage.record(today, "b", "1")
    assert usage.find(today, "a", "1") == DailyUsage(0, 1, 3, 2, 1)
    assert usage.find(tomorrow, "a", "1") == DailyUsage(0, 0, 0, 0, 0)


def test_question_limit_reads_its_variable():
    assert wiring.daily_limits_from_env({"ASK_QUESTION_LIMIT": "5"}).questions == 5
    assert wiring.daily_limits_from_env({}).questions == 20
    assert wiring.daily_limits_from_env({"ASK_QUESTION_LIMIT": "0"}).questions == 20
    assert wiring.own_key_limits_from_env({"ASK_QUESTION_LIMIT": "7"}).questions == 7


def test_use_case_uses_the_model_as_translator(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    wiring.get_answer_ask.cache_clear()
    try:
        use_case = wiring.get_answer_ask()
        assert use_case._translator is use_case._model
    finally:
        wiring.get_answer_ask.cache_clear()


def test_limits_default_without_variables(caplog):
    with caplog.at_level(logging.WARNING):
        assert wiring.daily_limits_from_env({}) == DailyLimits(50, 50, 500)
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
            {"ANTHROPIC_API_KEY": "sk-test", "ANTHROPIC_MODEL_HAIKU": "claude-opus-5-5"}
        )
    assert model._model == "claude-haiku-5-5"
    assert "ANTHROPIC_MODEL_HAIKU" in caplog.text


def test_model_choices_are_sonnet_and_haiku_with_one_client():
    haiku = wiring.model_from_env({"ANTHROPIC_API_KEY": "sk-test"})
    models = wiring.model_choices(haiku, {})
    assert models["haiku"] is haiku
    assert models["sonnet"]._model == "claude-sonnet-5-5"
    assert models["sonnet"].client is haiku.client


def test_unknown_sonnet_model_falls_back_to_sonnet(caplog):
    haiku = wiring.model_from_env({"ANTHROPIC_API_KEY": "sk-test"})
    with caplog.at_level(logging.WARNING):
        models = wiring.model_choices(haiku, {"ANTHROPIC_MODEL_SONNET": "gpt-x"})
    assert models["sonnet"]._model == "claude-sonnet-5-5"
    assert "ANTHROPIC_MODEL_SONNET" in caplog.text


def test_ollama_has_no_model_choices():
    model = wiring.model_from_env({"OLLAMA_URL": "http://ollama:11434"})
    assert wiring.model_choices(model, {}) is None


# --- Clave propia ---


def test_own_key_limits_default_to_one_hundred(caplog):
    with caplog.at_level(logging.WARNING):
        limits = wiring.own_key_limits_from_env({})
    assert limits.client == 100
    assert limits.ip == 100
    assert caplog.records == []


def test_own_key_limits_read_env_with_default_100():
    limits = wiring.own_key_limits_from_env({"ASK_OWN_KEY_LIMIT": " 7 "})
    assert (limits.client, limits.ip) == (7, 7)


def test_own_key_limits_do_not_cap_the_app():
    limits = wiring.own_key_limits_from_env({"ASK_OWN_KEY_LIMIT": "5"})
    assert limits.app == sys.maxsize


@pytest.mark.parametrize("value", ["mucho", "0", "-5", "1.5"])
def test_invalid_own_key_limit_warns_and_uses_100(value, caplog):
    with caplog.at_level(logging.WARNING):
        limits = wiring.own_key_limits_from_env({"ASK_OWN_KEY_LIMIT": value})
    assert (limits.client, limits.ip) == (100, 100)
    assert "ASK_OWN_KEY_LIMIT" in caplog.text


def test_empty_own_key_limit_uses_100_without_warning(caplog):
    with caplog.at_level(logging.WARNING):
        limits = wiring.own_key_limits_from_env({"ASK_OWN_KEY_LIMIT": ""})
    assert limits.client == 100
    assert caplog.records == []


class _Client:
    def __init__(self, fail_on_close: bool = False):
        self.closed = 0
        self.fail_on_close = fail_on_close

    def close(self):
        self.closed += 1
        if self.fail_on_close:
            raise RuntimeError("cierre fallido con sk-propia-secreta")


@pytest.fixture
def own_wiring(monkeypatch):
    built = []
    client = _Client()

    def build_client(api_key):
        built.append(api_key)
        return client

    monkeypatch.setattr(wiring, "build_client", build_client)
    monkeypatch.delenv("ANTHROPIC_MODEL_SONNET", raising=False)
    monkeypatch.delenv("ANTHROPIC_MODEL_HAIKU", raising=False)
    monkeypatch.delenv("ASK_OWN_KEY_LIMIT", raising=False)
    wiring._own_key_usage.cache_clear()
    yield built, client
    wiring._own_key_usage.cache_clear()


def test_own_key_answer_ask_builds_claude_with_that_key(own_wiring):
    built, client = own_wiring
    with wiring.own_key_answer_ask("sk-propia") as use_case:
        assert built == ["sk-propia"]
        assert use_case._model._client is client
        assert use_case._model._model == "claude-haiku-5-5"
        assert use_case._translator._model == "claude-haiku-5-5"
        assert use_case._limits.client == 100
        assert use_case._limits.app == sys.maxsize


def test_own_key_answer_ask_closes_client(own_wiring):
    _, client = own_wiring
    with wiring.own_key_answer_ask("sk-propia"):
        assert client.closed == 0
    assert client.closed == 1


def test_own_key_answer_ask_closes_client_when_the_body_fails(own_wiring):
    _, client = own_wiring
    with pytest.raises(ValueError), wiring.own_key_answer_ask("sk-propia"):
        raise ValueError("fallo")
    assert client.closed == 1


def test_own_key_close_failure_is_logged_without_the_key(own_wiring, caplog):
    _, client = own_wiring
    client.fail_on_close = True
    with (
        caplog.at_level(logging.WARNING),
        wiring.own_key_answer_ask("sk-propia-secreta"),
    ):
        pass
    assert client.closed == 1
    assert [r.levelno for r in caplog.records] == [logging.WARNING]
    assert "sk-propia-secreta" not in caplog.text
    assert "sk-propia-secreta" not in repr(caplog.records[0].__dict__)


def test_own_key_answer_ask_shares_parts_but_not_the_app_counter(own_wiring):
    from api.ask.infrastructure.counter_usage import CounterUsage

    with wiring.own_key_answer_ask("a") as first:
        pass
    with wiring.own_key_answer_ask("b") as second:
        pass
    assert first._usage is second._usage
    assert isinstance(first._usage, CounterUsage)
    assert first._usage is wiring._own_key_usage()
    assert first._tracer is second._tracer
    assert first._metrics is second._metrics


def test_app_usage_is_not_the_own_key_usage(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    wiring.get_answer_ask.cache_clear()
    try:
        assert wiring.get_answer_ask()._usage is not wiring._own_key_usage()
    finally:
        wiring.get_answer_ask.cache_clear()


def test_monthly_budget_default_and_valid_value():
    assert wiring.monthly_budget_from_env({}) == 10.0
    assert wiring.monthly_budget_from_env({"ASK_MONTHLY_BUDGET_USD": ""}) == 10.0
    assert wiring.monthly_budget_from_env({"ASK_MONTHLY_BUDGET_USD": " 25.5 "}) == 25.5


@pytest.mark.parametrize("value", ["0", "-3", "abc", "nan", "inf"])
def test_monthly_budget_invalid_value_warns_and_uses_default(value, caplog):
    with caplog.at_level("WARNING"):
        assert wiring.monthly_budget_from_env({"ASK_MONTHLY_BUDGET_USD": value}) == 10.0
    assert "ASK_MONTHLY_BUDGET_USD" in caplog.text
