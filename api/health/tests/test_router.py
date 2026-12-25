"""`GET /healthz/details`: estado sin secretos para la comprobación de producción."""

from __future__ import annotations

import importlib
from datetime import date

import pytest
from fastapi.testclient import TestClient

from api.ask import wiring as ask_wiring
from api.ask.domain import month_of
from api.main import create_app

health_router = importlib.import_module("api.health.router")

ALLOWED = {
    "status": {"ok", "degraded"},
    "database": {"ok", "unavailable", "not_configured"},
    "counters": {"postgres", "memory"},
    "converter": {"configured", "not_configured"},
    "ai": {"ok", "budget_exhausted", "not_configured"},
}


@pytest.fixture
def client(monkeypatch):
    for name in ("DATABASE_URL", "ANTHROPIC_API_KEY", "GOTENBERG_URL", "RENDER", "APP_ENV", "RENDER_GIT_COMMIT"):
        monkeypatch.delenv(name, raising=False)
    ask_wiring._spend.cache_clear()
    ask_wiring._topic_counters.cache_clear()
    yield TestClient(create_app())
    ask_wiring._spend.cache_clear()
    ask_wiring._topic_counters.cache_clear()


def test_without_database_key_or_converter(client):
    body = client.get("/healthz/details").json()
    assert body == {
        "status": "ok",
        "commit": "unknown",
        "database": "not_configured",
        "counters": "memory",
        "converter": "not_configured",
        "ai": "not_configured",
        "topic_doubtful_month": 0,
    }


def test_says_the_commit_render_deployed(client, monkeypatch):
    monkeypatch.setenv("RENDER_GIT_COMMIT", "a" * 40)
    assert client.get("/healthz/details").json()["commit"] == "a" * 40


def test_values_are_fixed_words_without_secrets(client, monkeypatch):
    secret, url = "sk-ant-secreta", "postgresql://user:clave@db.internal/x"
    monkeypatch.setenv("ANTHROPIC_API_KEY", secret)
    monkeypatch.setenv("GOTENBERG_URL", "https://conv.example")
    monkeypatch.setattr(health_router, "database_status", lambda environ: "ok")
    res = client.get("/healthz/details")
    assert res.status_code == 200
    body = res.json()
    for name, values in ALLOWED.items():
        assert body[name] in values
    assert isinstance(body["topic_doubtful_month"], int)
    assert secret not in res.text
    assert url not in res.text
    assert body["ai"] == "ok"
    assert body["converter"] == "configured"
    assert body["counters"] == "postgres"


def test_database_down_is_degraded_and_counts_in_memory(client, monkeypatch):
    monkeypatch.setattr(health_router, "database_status", lambda environ: "unavailable")
    body = client.get("/healthz/details").json()
    assert (body["status"], body["database"], body["counters"]) == ("degraded", "unavailable", "memory")


def test_budget_exhausted_is_reported_without_amounts(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-x")
    month = month_of(date.today())
    ask_wiring._spend().record(month, 25.0)
    body = client.get("/healthz/details").json()
    assert body["ai"] == "budget_exhausted"
    assert "25" not in str(body)
