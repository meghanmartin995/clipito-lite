"""Arranque en frío: la API arranca sin lo pesado y en producción lo carga en segundo plano."""

from __future__ import annotations

import logging
import subprocess
import sys
import threading
import time

from fastapi.testclient import TestClient

from api import ask
from api.ask import wiring as ask_wiring
from api.ask.infrastructure import guards
from api.main import create_app, warm_up_parts

HEAVY = ("anthropic", "langfuse", "presidio_analyzer", "spacy", "api.guards.pii")


def test_importing_the_api_loads_none_of_the_heavy_libraries():
    code = (
        "import sys, api.main; "
        f"print([m for m in {HEAVY!r} if m in sys.modules])"
    )
    result = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, check=True
    )
    assert result.stdout.strip() == "[]"


def test_the_ask_box_is_the_part_with_a_warm_up():
    app = create_app()
    assert ask.warm_up in app.state.warm_ups


def _run_lifespan(monkeypatch, env: dict[str, str], wait: float = 2.0) -> list[str]:
    for name in ("RENDER", "APP_ENV"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    done = threading.Event()
    calls: list[str] = []

    def fake():
        calls.append(threading.current_thread().name)
        done.set()

    app = create_app()
    app.state.warm_ups = [fake]
    with TestClient(app) as client:
        assert client.get("/healthz").status_code == 200
        done.wait(wait)
    return calls


def test_production_warms_up_in_a_background_thread(monkeypatch):
    assert _run_lifespan(monkeypatch, {"RENDER": "true"}) == ["warm-up"]
    assert _run_lifespan(monkeypatch, {"APP_ENV": "production"}) == ["warm-up"]


def test_local_and_tests_do_not_warm_up(monkeypatch):
    assert _run_lifespan(monkeypatch, {}, wait=0.3) == []


def test_a_failing_warm_up_does_not_stop_the_next_one(caplog):
    calls = []

    def broken():
        raise RuntimeError("sin red: sk-secreta")

    with caplog.at_level(logging.WARNING):
        warm_up_parts([broken, lambda: calls.append("ok")])
    assert calls == ["ok"]
    assert "sk-secreta" not in caplog.text


def test_ask_warm_up_builds_the_use_case_and_presidio(monkeypatch):
    calls = []
    monkeypatch.setattr(ask_wiring, "get_answer_ask", lambda: calls.append("ask"))
    monkeypatch.setattr(ask_wiring, "load_pii", lambda: calls.append("pii"))
    ask.warm_up()
    assert calls == ["ask", "pii"]


def test_ask_warm_up_failure_is_logged_and_not_raised(monkeypatch, caplog):
    def broken():
        raise RuntimeError("sk-secreta")

    monkeypatch.setattr(ask_wiring, "get_answer_ask", broken)
    with caplog.at_level(logging.WARNING):
        ask.warm_up()
    assert "precargar" in caplog.text
    assert "sk-secreta" not in caplog.text


def test_presidio_loads_once_even_when_a_request_arrives_during_the_warm_up(monkeypatch):
    from api.guards import pii

    builds = []

    def slow_mask(text):
        builds.append(text)
        time.sleep(0.05)
        return text, {}

    monkeypatch.setattr(pii, "mask", slow_mask)
    lazy = guards._LazyPii()
    threads = [threading.Thread(target=lazy.load) for _ in range(5)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(builds) == 1
    assert lazy.load() is pii
