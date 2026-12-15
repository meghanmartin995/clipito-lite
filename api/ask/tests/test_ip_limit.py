"""El límite diario por IP de `/api/ask` se sube por entorno; el de persona sigue en 10 (#90)."""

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


def test_defaults_are_ten_per_person_and_ten_per_ip():
    assert (DAILY_LIMIT_PER_CLIENT, DAILY_LIMIT_PER_IP) == (10, 10)
    limits = daily_limits_from_env({})
    assert (limits.client, limits.ip) == (10, 10)


def test_default_ip_limit_stops_a_classroom_at_ten():
    post = classroom({})
    assert [post(f"alumno-{n}") for n in range(10)] == [200] * 10
    assert post("alumno-10") == 429


def test_raised_ip_limit_serves_a_classroom_but_keeps_ten_per_person():
    post = classroom({"ASK_LIMIT_PER_IP": "30"})
    for n in range(3):
        assert [post(f"alumno-{n}") for _ in range(10)] == [200] * 10
    assert post("alumno-0") == 429  # cada persona sigue con 10
    assert post("alumno-3") == 429  # la IP llega a 30


def test_ip_limit_env_leaves_the_person_limit_alone():
    limits = daily_limits_from_env({"ASK_LIMIT_PER_IP": "300"})
    assert (limits.client, limits.ip) == (10, 300)


def test_blueprint_raises_the_ip_limit_for_a_class_and_keeps_the_rest():
    api = _env_vars("clipito-lite-api")
    # Una clase en la misma wifi sale por una sola IP: la demo admite 300 por IP.
    assert _value(api["ASK_LIMIT_PER_IP"]) == "300"
    assert int(_value(api["ASK_LIMIT_PER_IP"])) > DAILY_LIMIT_PER_IP
    # Por persona, de la app y el presupuesto del mes siguen en sus valores por defecto.
    for name in ("ASK_LIMIT_PER_CLIENT", "ASK_LIMIT_APP", "ASK_MONTHLY_BUDGET_USD"):
        assert name not in api
