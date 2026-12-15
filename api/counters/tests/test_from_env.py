"""Dónde viven los contadores según el entorno, y el estado de la base para `/healthz/details`."""

from __future__ import annotations

import logging

import pytest

from api.counters import (
    FallbackCounters,
    MemoryCounters,
    counters_from_env,
    database_status,
    forget_shared,
)

URL = "postgresql://u:p@h/db"


@pytest.fixture(autouse=True)
def fresh():
    forget_shared()
    yield
    forget_shared()


def test_without_database_each_call_gets_its_own_memory():
    first = counters_from_env({})
    second = counters_from_env({"SIGN_STORE_KEY": "k"})
    assert isinstance(first, MemoryCounters)
    assert first is not second


def test_database_without_key_stays_in_memory_and_warns(caplog):
    with caplog.at_level(logging.WARNING):
        counters = counters_from_env({"DATABASE_URL": URL, "SIGN_STORE_KEY": " "})
    assert isinstance(counters, MemoryCounters)
    assert "SIGN_STORE_KEY" in caplog.text
    assert URL not in caplog.text


def test_database_and_key_share_one_postgres_with_fallback():
    env = {"DATABASE_URL": URL, "SIGN_STORE_KEY": "k"}
    counters = counters_from_env(env)
    assert isinstance(counters, FallbackCounters)
    assert counters_from_env(env) is counters
    assert counters_from_env({**env, "SIGN_STORE_KEY": "otra"}) is not counters


def test_database_status_not_configured_ok_unavailable_and_cached(monkeypatch):
    assert database_status({}) == "not_configured"
    env = {"DATABASE_URL": URL, "SIGN_STORE_KEY": "k"}
    counters = counters_from_env(env)
    answers = iter([True, False])
    calls = []

    def ping():
        calls.append(1)
        return next(answers)

    monkeypatch.setattr(counters, "ping", ping)
    now = [100.0]
    assert database_status(env, clock=lambda: now[0]) == "ok"
    now[0] = 120.0
    assert database_status(env, clock=lambda: now[0]) == "ok"
    assert len(calls) == 1
    now[0] = 131.0
    assert database_status(env, clock=lambda: now[0]) == "unavailable"
    assert len(calls) == 2
