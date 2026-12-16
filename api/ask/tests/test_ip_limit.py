"""El límite diario por IP de `/api/ask` se sube por entorno; el de persona es 50, el límite de la demo (#90, #177)."""

import pytest
from fastapi.testclient import TestClient

from api.ask.application import AnswerAsk
from api.ask.domain import DAILY_LIMIT_PER_CLIENT, DAILY_LIMIT_PER_IP
from api.ask.infrastructure.anthropic_model import HaikuModel
from api.ask.infrastructure.guards import GuardsAdapter
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.infrastructure.metrics import PrometheusAskMetrics
from api.ask.tests.conftest import FakeAnthropic, FakeClock, FakeTracer, tool_use
from api.ask.wiring import daily_limits_from_env, get_answer_ask
from api.main import create_app
from api.tests.test_deploy_config import _env_vars, _value


@pytest.fixture(autouse=True)
def _no_ollama(monkeypatch):
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:9")


def classroom(environ):
    """Una wifi: todas las peticiones salen de la misma IP del TestClient."""
    use_case = AnswerAsk(
        GuardsAdapter(),
        HaikuModel(FakeAnthropic([tool_use("fill", {})])),
        MemoryUsage(),
        FakeTracer(),
        PrometheusAskMetrics(),
        FakeClock(),
        limits=daily_limits_from_env(environ),
    )
    app = create_app()
    app.dependency_overrides[get_answer_ask] = lambda: use_case
    client = TestClient(app)

    def post(student: str) -> int:
        body = {"request": "resalta renta", "page_text": "", "page_count": 2}
        response = client.post("/api/ask", json=body, headers={"X-Client-Id": student})
        return response.status_code

    return post


def test_defaults_are_fifty_per_person_and_fifty_per_ip():
    assert (DAILY_LIMIT_PER_CLIENT, DAILY_LIMIT_PER_IP) == (50, 50)
    limits = daily_limits_from_env({})
    assert (limits.client, limits.ip) == (50, 50)


def test_default_ip_limit_is_not_below_one_person():
    post = classroom({})
    assert [post("alumno-0") for _ in range(50)] == [200] * 50
    assert post("alumno-1") == 429


def test_raised_ip_limit_serves_a_classroom_but_keeps_fifty_per_person():
    post = classroom({"ASK_LIMIT_PER_IP": "150"})
    for n in range(3):
        assert [post(f"alumno-{n}") for _ in range(50)] == [200] * 50
    assert post("alumno-0") == 429  # cada persona sigue con 50
    assert post("alumno-3") == 429  # la IP llega a 150


def test_ip_limit_env_leaves_the_person_limit_alone():
    limits = daily_limits_from_env({"ASK_LIMIT_PER_IP": "300"})
    assert (limits.client, limits.ip) == (50, 300)


def test_blueprint_declares_the_demo_limits_and_keeps_the_rest():
    api = _env_vars("clipito-lite-api")
    # Una clase en la misma wifi sale por una sola IP: la demo admite 300 por IP.
    assert _value(api["ASK_LIMIT_PER_IP"]) == "300"
    assert int(_value(api["ASK_LIMIT_PER_IP"])) > DAILY_LIMIT_PER_IP
    # Por persona, 50: el límite de la demo, igual que el valor por defecto.
    assert int(_value(api["ASK_LIMIT_PER_CLIENT"])) == DAILY_LIMIT_PER_CLIENT == 50
    # La app y el presupuesto del mes siguen en sus valores por defecto.
    for name in ("ASK_LIMIT_APP", "ASK_MONTHLY_BUDGET_USD"):
        assert name not in api
