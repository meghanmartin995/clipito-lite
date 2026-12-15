"""`LangfuseTracer` no manda el id del navegador; sí el de la evaluación."""

from __future__ import annotations

from contextlib import nullcontext
from dataclasses import fields
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.ask.application import AskTrace
from api.ask.infrastructure import langfuse_tracer
from api.ask.infrastructure.langfuse_tracer import LangfuseTracer


def _trace(client_id: str) -> AskTrace:
    values: dict[str, Any] = {}
    for f in fields(AskTrace):
        if f.name == "client_id":
            values[f.name] = client_id
        elif "list" in str(f.type):
            values[f.name] = []
        elif "int" in str(f.type):
            values[f.name] = 0
        elif "float" in str(f.type):
            values[f.name] = 0.0
        elif "dict" in str(f.type):
            values[f.name] = {}
        else:
            values[f.name] = ""
    return AskTrace(**values)


@pytest.fixture
def propagated(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def fake(**kwargs: Any):
        calls.append(kwargs)
        return nullcontext()

    monkeypatch.setattr(langfuse_tracer, "propagate_attributes", fake)
    return calls


def _client() -> MagicMock:
    client = MagicMock()
    client.start_as_current_observation.return_value = nullcontext(
        MagicMock(trace_id="t-1")
    )
    return client


def test_browser_id_is_not_sent(propagated: list[dict[str, Any]]) -> None:
    client = _client()
    LangfuseTracer(client).record(_trace("browser-123"))
    assert propagated == [{"trace_name": "ask", "environment": "development"}]
    assert "browser-123" not in repr(client.mock_calls)


def test_eval_id_is_sent_as_user_id(propagated: list[dict[str, Any]]) -> None:
    LangfuseTracer(_client()).record(_trace("eval-run1-case2"))
    assert propagated == [
        {"trace_name": "ask", "environment": "eval", "user_id": "eval-run1-case2"}
    ]


def test_generation_carries_cache_tokens_and_total_cost() -> None:
    client = _client()
    trace = _trace("browser-1")
    trace.model = "claude-haiku-5-5"
    trace.input_tokens, trace.output_tokens = 100, 50
    trace.cache_read_input_tokens, trace.cache_creation_input_tokens = 2000, 300
    trace.cost = 0.0123
    LangfuseTracer(client).record(trace)
    generation = next(
        call.kwargs
        for call in client.start_as_current_observation.call_args_list
        if call.kwargs.get("as_type") == "generation"
    )
    assert generation["usage_details"] == {
        "input": 100,
        "output": 50,
        "cache_read_input_tokens": 2000,
        "cache_creation_input_tokens": 300,
    }
    assert generation["cost_details"] == {"total": 0.0123}


@pytest.mark.parametrize("route", ["rules", "llm", ""])
def test_ask_observation_carries_the_route(route: str) -> None:
    client = _client()
    trace = _trace("browser-1")
    trace.route = route
    LangfuseTracer(client).record(trace)
    ask = client.start_as_current_observation.call_args_list[0].kwargs
    assert ask["name"] == "ask"
    assert ask["metadata"]["route"] == route


def test_rules_route_creates_no_haiku_observation() -> None:
    client = _client()
    trace = _trace("browser-1")
    trace.route = "rules"
    trace.model = ""
    LangfuseTracer(client).record(trace)
    names = [
        c.kwargs["name"] for c in client.start_as_current_observation.call_args_list
    ]
    assert names == ["ask"]
