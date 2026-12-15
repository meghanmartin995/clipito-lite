"""Entorno de Langfuse de cada traza según su origen (issue 104)."""

from __future__ import annotations

from contextlib import nullcontext
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.ask.infrastructure import langfuse_tracer
from api.ask.infrastructure.langfuse_tracer import (
    LangfuseTracer,
    NullTracer,
    build_tracer,
    trace_environment,
)
from api.ask.tests.test_langfuse_tracer import _trace
from api.ask.wiring import tracing_environment_from_env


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


def test_eval_trace_has_eval_environment_and_user(
    propagated: list[dict[str, Any]],
) -> None:
    LangfuseTracer(_client(), environment="production").record(
        _trace("eval-20261215T100000Z-n-01")
    )
    assert propagated == [
        {
            "trace_name": "ask",
            "environment": "eval",
            "user_id": "eval-20261215T100000Z-n-01",
        }
    ]


def test_loadtest_trace_has_loadtest_environment_and_user(
    propagated: list[dict[str, Any]],
) -> None:
    LangfuseTracer(_client(), environment="production").record(
        _trace("loadtest-real-3")
    )
    assert propagated == [
        {"trace_name": "ask", "environment": "loadtest", "user_id": "loadtest-real-3"}
    ]


@pytest.mark.parametrize(
    ("environ", "expected"),
    [
        ({}, "development"),
        ({"RENDER": "true"}, "production"),
        ({"APP_ENV": "Production"}, "production"),
        ({"APP_ENV": "staging"}, "development"),
        ({"LANGFUSE_TRACING_ENVIRONMENT": "staging", "RENDER": "true"}, "staging"),
        ({"LANGFUSE_TRACING_ENVIRONMENT": "Prod", "RENDER": "true"}, "production"),
        ({"LANGFUSE_TRACING_ENVIRONMENT": "langfuse-x"}, "development"),
        ({"LANGFUSE_TRACING_ENVIRONMENT": "a" * 41}, "development"),
        ({"LANGFUSE_TRACING_ENVIRONMENT": "  "}, "development"),
    ],
)
def test_browser_trace_environment_from_env(
    environ: dict[str, str], expected: str, propagated: list[dict[str, Any]]
) -> None:
    client = _client()
    LangfuseTracer(client, environment=tracing_environment_from_env(environ)).record(
        _trace("browser-9f2c")
    )
    assert propagated == [{"trace_name": "ask", "environment": expected}]
    assert "browser-9f2c" not in repr(client.mock_calls)


def test_invalid_environment_variable_warns(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level("WARNING"):
        assert tracing_environment_from_env({"LANGFUSE_TRACING_ENVIRONMENT": "QA"}) == (
            "development"
        )
    assert "LANGFUSE_TRACING_ENVIRONMENT" in caplog.text
    assert "QA" not in caplog.text


@pytest.mark.parametrize(
    ("client_id", "expected"),
    [
        ("eval-x", "eval"),
        ("loadtest-x", "loadtest"),
        ("evaluation", "production"),
        ("my-loadtest-1", "production"),
        ("", "production"),
    ],
)
def test_trace_environment_by_prefix(client_id: str, expected: str) -> None:
    assert trace_environment(client_id, "production") == expected


def test_build_tracer_passes_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(langfuse_tracer, "Langfuse", MagicMock())
    tracer = build_tracer("pk", "sk", "https://eu", "production")
    assert isinstance(tracer, LangfuseTracer)
    assert tracer._environment == "production"
    assert isinstance(build_tracer(None, "sk", None, "production"), NullTracer)
