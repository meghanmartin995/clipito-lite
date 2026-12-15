"""Un plan de más de 8 pasos se rechaza con una respuesta clara (#90)."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.ask.application import AnswerAsk
from api.ask.domain import TOO_MANY_STEPS_MESSAGE
from api.ask.infrastructure.anthropic_model import HaikuModel
from api.ask.infrastructure.guards import GuardsAdapter
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.infrastructure.metrics import PrometheusAskMetrics
from api.ask.tests.conftest import FakeAnthropic, FakeClock, FakeTracer, tool_use
from api.ask.wiring import daily_limits_from_env, get_answer_ask
from api.main import create_app

MAX_STEPS = json.loads(
    (Path(__file__).parents[3] / "shared" / "tools.json").read_text("utf-8")
)["limits"]["max_steps"]
HEADERS = {"X-Client-Id": "client-1"}


@pytest.fixture(autouse=True)
def _no_ollama(monkeypatch):
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:9")


def build(content, environ=None):
    tracer = FakeTracer()
    use_case = AnswerAsk(
        GuardsAdapter(),
        HaikuModel(FakeAnthropic(content)),
        MemoryUsage(),
        tracer,
        PrometheusAskMetrics(),
        FakeClock(),
        limits=daily_limits_from_env(environ or {}),
    )
    app = create_app()
    app.dependency_overrides[get_answer_ask] = lambda: use_case
    return TestClient(app), tracer


def post(client, request="resalta renta, fírmalo y gira todas las páginas"):
    body = {"request": request, "page_text": "", "page_count": 3}
    return client.post("/api/ask", json=body, headers=HEADERS)


def test_more_than_max_steps_is_refused_with_a_clear_answer():
    client, tracer = build([tool_use("undo", {})] * (MAX_STEPS + 1))
    response = post(client)
    assert response.status_code == 200
    body = response.json()
    assert body["blocked"] is False
    assert body["tool_calls"] == [
        {"name": "answer", "input": {"text": TOO_MANY_STEPS_MESSAGE}}
    ]
    trace = tracer.traces[0]
    assert trace.valid_tool_calls == body["tool_calls"]
    reasons = {e["reason"] for e in trace.events if e.get("guard") == "output"}
    assert reasons == {"too_many_steps"}


def test_max_steps_still_run():
    client, _ = build([tool_use("undo", {})] * MAX_STEPS)
    calls = post(client).json()["tool_calls"]
    assert [c["name"] for c in calls] == ["undo"] * MAX_STEPS


def test_message_names_the_contract_limit():
    assert str(MAX_STEPS) in TOO_MANY_STEPS_MESSAGE
    assert len(TOO_MANY_STEPS_MESSAGE) < 600


def test_without_actions_left_the_actions_limit_wins():
    client, _ = build(
        [tool_use("undo", {})] * (MAX_STEPS + 1),
        environ={"ASK_LIMIT_PER_CLIENT": "1"},
    )
    assert post(client).status_code == 200
    response = post(client)
    assert response.status_code == 429
    assert response.json()["error"] == "actions_limit_reached"
