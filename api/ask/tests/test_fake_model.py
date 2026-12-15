import logging

import httpx

from api.ask import wiring
from api.ask.infrastructure.anthropic_model import HaikuModel
from api.ask.infrastructure.fake_model import FAKE_TOOL_CALLS, FakeModel
from api.ask.infrastructure.ollama_model import OllamaModel

CONTRACT = [{"name": "fill", "input": {}}, {"name": "sign", "input": {}}]


def test_fake_model_replies_contract_without_network(monkeypatch):
    def boom(*args, **kwargs):
        raise AssertionError("no debe abrir conexiones")

    monkeypatch.setattr(httpx.Client, "send", boom)
    reply = FakeModel().plan("rellena", "texto de la página", 1)
    assert reply.tool_calls == CONTRACT
    assert (reply.input_tokens, reply.output_tokens, reply.cost) == (0, 0, 0.0)
    assert reply.model == "fake"


def test_fake_model_returns_a_fresh_copy():
    first = FakeModel().plan("a", "b", 1)
    first.tool_calls[0]["input"]["x"] = 1
    first.tool_calls.pop()
    assert FAKE_TOOL_CALLS == CONTRACT
    assert FakeModel().plan("a", "b", 1).tool_calls == CONTRACT


def test_ask_model_fake_wins_over_api_key_and_warns(caplog):
    with caplog.at_level(logging.WARNING):
        model = wiring.model_from_env(
            {"ASK_MODEL": " fake ", "ANTHROPIC_API_KEY": "sk-x"}
        )
    assert isinstance(model, FakeModel)
    assert "ASK_MODEL=fake" in caplog.text


def test_without_ask_model_nothing_changes():
    assert isinstance(wiring.model_from_env({"ANTHROPIC_API_KEY": "sk-x"}), HaikuModel)
    assert isinstance(wiring.model_from_env({}), OllamaModel)
    assert isinstance(wiring.model_from_env({"ASK_MODEL": ""}), OllamaModel)


def test_unknown_ask_model_warns_and_keeps_previous_behaviour(caplog):
    with caplog.at_level(logging.WARNING):
        model = wiring.model_from_env({"ASK_MODEL": "otro"})
    assert isinstance(model, OllamaModel)
    assert "ASK_MODEL" in caplog.text


def test_api_answers_with_the_fake_model():
    from fastapi.testclient import TestClient

    from api.ask.application import AnswerAsk
    from api.ask.infrastructure.guards import GuardsAdapter
    from api.ask.infrastructure.memory_usage import MemoryUsage
    from api.ask.infrastructure.metrics import PrometheusAskMetrics
    from api.ask.tests.conftest import FakeClock, FakeTracer
    from api.ask.wiring import get_answer_ask
    from api.main import create_app

    use_case = AnswerAsk(
        GuardsAdapter(),
        FakeModel(),
        MemoryUsage(),
        FakeTracer(),
        PrometheusAskMetrics(),
        FakeClock(),
    )
    app = create_app()
    app.dependency_overrides[get_answer_ask] = lambda: use_case
    response = TestClient(app).post(
        "/api/ask",
        json={
            "request": "Rellena este documento con mis datos",
            "page_text": "Nombre: ______",
            "page_count": 1,
        },
        headers={"X-Client-Id": "fake-1"},
    )
    assert response.status_code == 200
    assert response.json()["tool_calls"] == CONTRACT


def test_fake_model_translates_to_the_same_text():
    reply = FakeModel().translate("Hola", "en")
    assert reply.text == "Hola"
    assert reply.cost == 0.0
