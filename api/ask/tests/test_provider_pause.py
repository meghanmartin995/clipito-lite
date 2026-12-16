"""Un 429 de Anthropic pausa la caja un rato acotado: la pausa siempre caduca, sin reiniciar la API."""

from __future__ import annotations

from types import SimpleNamespace

import anthropic
import httpx
import pytest

from api.ask import wiring
from api.ask.application import (
    NO_CREDIT_PAUSE_SECONDS,
    AskError,
    ModelBudgetExhausted,
    ModelRateLimited,
    ModelUnavailable,
    ProviderPause,
)
from api.ask.infrastructure.anthropic_model import HaikuModel
from api.ask.infrastructure.memory_spend import MemorySpend
from api.ask.tests.conftest import FakeAnthropic, command, reply


class SequenceModel:
    """Falla o responde en el orden dado; la última respuesta se repite."""

    prompt_version = "v1"

    def __init__(self, *outcomes) -> None:
        self.outcomes = list(outcomes)
        self.calls = 0

    def plan(self, request, page_text, page_count=1, has_signature=None, extra_text="", items=None, history=(), history_summary=""):
        self.calls += 1
        outcome = self.outcomes[min(self.calls, len(self.outcomes)) - 1]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def _rate_limit(headers: dict[str, str] | None = None) -> anthropic.RateLimitError:
    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    response = httpx.Response(429, request=request, headers=headers or {})
    return anthropic.RateLimitError("rate limited", response=response, body=None)


def _ask(h):
    # Una pregunta va siempre al modelo: la ruta de reglas solo atiende órdenes.
    return h.use_case.answer(command("¿Qué dice la cláusula 2?"))


def _code(h) -> str:
    with pytest.raises(AskError) as error:
        _ask(h)
    return error.value.code


def test_429_without_retry_after_is_rate_limited_and_with_it_is_unavailable():
    with pytest.raises(ModelRateLimited):
        HaikuModel(FakeAnthropic(error=_rate_limit())).plan("x", "y", 1)
    with pytest.raises(ModelUnavailable) as error:
        HaikuModel(FakeAnthropic(error=_rate_limit({"retry-after": "5"}))).plan("x", "y", 1)
    assert not isinstance(error.value, ModelBudgetExhausted)


def test_the_box_answers_again_after_the_backoff(harness):
    model = SequenceModel(ModelRateLimited("429"), reply(("fill", {})))
    h = harness(spend=MemorySpend(), budget=10.0, model=model)
    assert _code(h) == "BUDGET_EXHAUSTED"
    # Durante la pausa no se llama al modelo ni se cuenta la petición.
    assert _code(h) == "BUDGET_EXHAUSTED"
    assert model.calls == 1
    h.clock._now += 15
    assert _ask(h).tool_calls == [{"name": "fill", "input": {}}]
    assert model.calls == 2
    assert h.use_case.is_paused() is False


def test_429_with_retry_after_does_not_pause_the_box(harness):
    model = SequenceModel(ModelUnavailable("429 con retry-after"), reply(("fill", {})))
    h = harness(spend=MemorySpend(), budget=10.0, model=model)
    with pytest.raises(ModelUnavailable):
        _ask(h)
    assert h.use_case.is_paused() is False
    assert _ask(h).tool_calls == [{"name": "fill", "input": {}}]


def test_consecutive_429s_double_the_pause_up_to_two_minutes_and_an_answer_resets_it():
    pause = ProviderPause()
    assert [pause.start(0.0, rate_limited=True) for _ in range(6)] == [15, 30, 60, 120, 120, 120]
    pause.answered()
    assert pause.start(0.0, rate_limited=True) == 15


def test_no_credit_pauses_ten_minutes_and_then_tries_again(harness):
    model = SequenceModel(ModelBudgetExhausted("sin crédito"), reply(("fill", {})))
    h = harness(spend=MemorySpend(), budget=10.0, model=model)
    assert _code(h) == "BUDGET_EXHAUSTED"
    h.clock._now += NO_CREDIT_PAUSE_SECONDS - 5
    assert _code(h) == "BUDGET_EXHAUSTED"
    assert model.calls == 1
    h.clock._now += 10
    assert _ask(h).tool_calls == [{"name": "fill", "input": {}}]


def test_a_new_use_case_after_a_restart_starts_without_a_pause(harness):
    spend = MemorySpend()
    first = harness(spend=spend, budget=10.0, model=SequenceModel(ModelRateLimited("429")))
    assert _code(first) == "BUDGET_EXHAUSTED"
    second = harness(spend=spend, budget=10.0, model=SequenceModel(reply(("fill", {}))))
    assert second.use_case.is_paused() is False
    assert _ask(second).tool_calls == [{"name": "fill", "input": {}}]


class _Built:
    """Hace de `get_answer_ask` con el caso de uso ya construido."""

    def __init__(self, use_case) -> None:
        self.use_case = use_case

    def __call__(self):
        return self.use_case

    def cache_info(self):
        return SimpleNamespace(currsize=1)


def test_health_details_report_the_pause(monkeypatch, harness):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-x")
    wiring._spend.cache_clear()
    paused = harness(spend=MemorySpend(), budget=10.0, model=SequenceModel(ModelRateLimited("429")))
    _code(paused)
    monkeypatch.setattr(wiring, "get_answer_ask", _Built(paused.use_case))
    try:
        assert wiring.ai_status() == "budget_exhausted"
        paused.clock._now += 15
        assert wiring.ai_status() == "ok"
    finally:
        wiring._spend.cache_clear()
