import logging
import sys
import textwrap
from datetime import timedelta
from unittest import mock

import pytest
from fastapi.testclient import TestClient

from api import sentry as sentry_mod
from api.main import create_app, include_parts
from api.sign_requests import wiring
from api.sign_requests.cleanup import ExpiredCleanup
from api.sign_requests.tests.conftest import Cases, make_command


def test_healthz():
    res = TestClient(create_app()).get("/healthz")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_metrics_counts_requests():
    client = TestClient(create_app())
    client.get("/healthz")
    res = client.get("/metrics")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/plain")
    lines = [l for l in res.text.splitlines() if l.startswith("http_requests_total{")]
    assert any('path="/healthz"' in l and 'method="GET"' in l and 'status="200"' in l for l in lines)


def test_sentry_off_without_dsn(monkeypatch):
    with mock.patch.object(sentry_mod.sentry_sdk, "init") as init:
        assert sentry_mod.init_sentry(None) is False
        assert sentry_mod.init_sentry("") is False
        init.assert_not_called()
        monkeypatch.delenv("SENTRY_DSN", raising=False)
        res = TestClient(create_app()).get("/healthz")
        assert res.status_code == 200
        init.assert_not_called()


def test_sentry_on_without_pii():
    with mock.patch.object(sentry_mod.sentry_sdk, "init") as init:
        assert sentry_mod.init_sentry("https://key@example.invalid/1") is True
    kwargs = init.call_args.kwargs
    assert kwargs["dsn"] == "https://key@example.invalid/1"
    assert kwargs["send_default_pii"] is False
    assert kwargs.get("max_request_body_size") == "never"


def test_sentry_init_disables_local_variables():
    import sentry_sdk

    try:
        assert sentry_mod.init_sentry("https://key@example.invalid/1") is True
        assert sentry_sdk.get_client().options["include_local_variables"] is False
    finally:
        sentry_sdk.get_client().close()


def _make_package(tmp_path, monkeypatch, name, parts):
    pkg = tmp_path / name
    pkg.mkdir()
    (pkg / "__init__.py").write_text("")
    for part, files in parts.items():
        d = pkg / part
        d.mkdir()
        for fname, body in files.items():
            (d / fname).write_text(textwrap.dedent(body))
    monkeypatch.syspath_prepend(str(tmp_path))
    for key in [k for k in sys.modules if k == name or k.startswith(name + ".")]:
        del sys.modules[key]
    return __import__(name)


ROUTER = """
    from fastapi import APIRouter
    router = APIRouter()

    @router.get("/{path}")
    def hello():
        return {"hi": 1}
"""


def test_include_parts(tmp_path, monkeypatch):
    from fastapi import FastAPI

    pkg = _make_package(
        tmp_path,
        monkeypatch,
        "fakeparts_ok",
        {
            "with_init": {"__init__.py": ROUTER.replace("{path}", "one")},
            "with_file": {"__init__.py": "", "router.py": ROUTER.replace("{path}", "two")},
            "no_router": {"__init__.py": "x = 1\n"},
            "_private": {"__init__.py": ROUTER.replace("{path}", "hidden")},
            "tests": {"__init__.py": ROUTER.replace("{path}", "tst")},
        },
    )
    app = FastAPI()
    include_parts(app, pkg)
    paths = set(app.openapi()["paths"])
    assert {"/one", "/two"} <= paths
    assert "/hidden" not in paths and "/tst" not in paths
    assert len(paths) == 2
    client = TestClient(app)
    assert client.get("/one").status_code == 200
    assert client.get("/two").status_code == 200


def test_include_parts_propagates_import_errors(tmp_path, monkeypatch):
    from fastapi import FastAPI

    pkg = _make_package(
        tmp_path, monkeypatch, "fakeparts_bad", {"broken": {"__init__.py": "raise RuntimeError('boom')\n"}}
    )
    with pytest.raises(RuntimeError, match="boom"):
        include_parts(FastAPI(), pkg)


def _preflight(origin: str):
    client = TestClient(create_app())
    return client.options(
        "/healthz",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "X-Client-Id",
        },
    )


def test_cors_allows_default_origin(monkeypatch):
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    response = _preflight("http://localhost:5173")
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "x-client-id" in response.headers["access-control-allow-headers"].lower()


def test_cors_uses_allowed_origins_and_rejects_others(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://app.example, https://web.example")
    assert _preflight("https://web.example").headers["access-control-allow-origin"] == "https://web.example"
    assert "access-control-allow-origin" not in _preflight("https://evil.example").headers


def _ask_preflight(origin: str):
    return TestClient(create_app()).options(
        "/api/ask",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "X-Client-Id, Content-Type",
        },
    )


def test_cors_allows_configured_origin_with_client_id(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://web.example")
    response = _ask_preflight("https://web.example")
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "https://web.example"
    assert "POST" in response.headers["access-control-allow-methods"]
    assert "x-client-id" in response.headers["access-control-allow-headers"].lower()


def test_cors_rejects_other_origin(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://web.example")
    response = _ask_preflight("https://evil.example")
    assert "access-control-allow-origin" not in response.headers


def test_cors_allows_api_key_header(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://web.example")
    response = TestClient(create_app()).options(
        "/api/ask",
        headers={
            "Origin": "https://web.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "X-Api-Key, X-Client-Id, Content-Type",
        },
    )
    assert response.status_code == 200
    allowed = response.headers["access-control-allow-headers"].lower()
    assert "x-api-key" in allowed
    assert "x-client-id" in allowed
    assert "content-type" in allowed


def test_sentry_event_hides_api_key_header(monkeypatch):
    import sentry_sdk
    from fastapi import FastAPI

    secret = "sk-ant-secreta-para-sentry"
    events = []
    real_init = sentry_sdk.init

    def init_with_capture(**kwargs):
        return real_init(**kwargs, transport=events.append)

    monkeypatch.setattr(sentry_mod.sentry_sdk, "init", init_with_capture)
    try:
        assert sentry_mod.init_sentry("https://key@example.invalid/1") is True
        app = FastAPI()

        @app.post("/boom")
        def boom():
            raise RuntimeError("fallo de prueba")

        client = TestClient(app, raise_server_exceptions=False)
        response = client.post("/boom", headers={"X-Api-Key": secret})
        assert response.status_code == 500
        sentry_sdk.flush()
    finally:
        sentry_sdk.get_client().close()
    assert events, "Sentry no ha enviado el evento"
    assert secret not in repr(events)


def test_feedback_router_included(monkeypatch):
    monkeypatch.setenv("API_DOCS", "true")
    paths = TestClient(create_app()).get("/openapi.json").json()["paths"]
    assert "post" in paths["/api/feedback"]


@pytest.mark.parametrize("value", [None, "", "false", "1"])
def test_docs_only_with_api_docs(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("API_DOCS", raising=False)
    else:
        monkeypatch.setenv("API_DOCS", value)
    client = TestClient(create_app())
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_docs_served_with_api_docs_true(monkeypatch):
    monkeypatch.setenv("API_DOCS", "true")
    client = TestClient(create_app())
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 200


def test_metrics_needs_the_token_when_set(monkeypatch):
    monkeypatch.setenv("METRICS_TOKEN", "s3cret")
    client = TestClient(create_app())
    assert client.get("/metrics").status_code == 401
    assert client.get("/metrics", headers={"Authorization": "Bearer nope"}).status_code == 401
    assert client.get("/metrics", headers={"Authorization": "s3cret"}).status_code == 401
    ok = client.get("/metrics", headers={"Authorization": "Bearer s3cret"})
    assert ok.status_code == 200
    assert ok.headers["content-type"].startswith("text/plain")
    assert client.get("/healthz").status_code == 200


def test_metrics_open_without_token(monkeypatch):
    monkeypatch.delenv("METRICS_TOKEN", raising=False)
    assert TestClient(create_app()).get("/metrics").status_code == 200


@pytest.fixture
def fresh_wiring():
    """Cachés de `wiring` limpias antes y después: ningún test hereda almacén ni limpieza."""
    wiring.get_use_cases.cache_clear()
    wiring.get_cleanup.cache_clear()
    yield
    wiring.get_use_cases.cache_clear()
    wiring.get_cleanup.cache_clear()


@pytest.fixture
def cases(fresh_wiring, monkeypatch) -> Cases:
    """Los casos de uso de `wiring` son los de `Cases`, con reloj a mano."""
    cases = Cases()
    monkeypatch.setattr(wiring, "get_use_cases", lambda: cases.use_cases)
    monkeypatch.setattr(
        wiring,
        "ExpiredCleanup",
        lambda purge, now: ExpiredCleanup(purge, cases.clock.now),
    )
    return cases


def stored(cases: Cases) -> int:
    return len(cases.store._by_signer)


def test_startup_and_healthz_purge_gone_requests(cases):
    cases.use_cases.send.send(make_command(client_id="a"))
    cases.clock.advance(timedelta(days=31))
    assert stored(cases) == 1
    with TestClient(create_app()):
        pass  # El arranque borra lo vencido y el `with` espera a que acabe al salir.
    assert stored(cases) == 0

    with TestClient(create_app()) as client:
        cases.use_cases.send.send(make_command(client_id="b"))
        cases.clock.advance(timedelta(days=31))
        assert stored(cases) == 1
        cases.clock.advance(timedelta(hours=2))
        assert client.get("/healthz").json() == {"status": "ok"}
        assert stored(cases) == 0


def test_startup_runs_the_purge_once_and_waits_for_it_on_shutdown(monkeypatch):
    calls = []
    monkeypatch.setattr("api.main.purge_expired", lambda: calls.append("start"))
    with TestClient(create_app()):
        pass
    assert calls == ["start"]


def test_healthz_triggers_the_purge_if_due(monkeypatch):
    calls = []
    monkeypatch.setattr("api.main.purge_expired", lambda: None)
    monkeypatch.setattr("api.main.purge_expired_if_due", lambda: calls.append("due"))
    client = TestClient(create_app())
    assert client.get("/healthz").status_code == 200
    assert client.get("/healthz").status_code == 200
    assert calls == ["due", "due"]


def test_healthz_stays_200_when_the_purge_fails(cases, caplog):
    def broken(*args, **kwargs):
        raise RuntimeError("almacén roto")

    cases.store.remove_gone = broken
    with caplog.at_level(logging.WARNING), TestClient(create_app()) as client:
        cases.clock.advance(timedelta(hours=2))
        res = client.get("/healthz")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
    assert "No se pudo borrar lo vencido" in caplog.text


def test_startup_reports_missing_database_url(fresh_wiring, monkeypatch, caplog):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with (
        mock.patch.object(sentry_mod.sentry_sdk, "capture_message") as capture,
        caplog.at_level(logging.ERROR),
        TestClient(create_app()) as client,
    ):
        assert client.get("/healthz").status_code == 200
        res = client.get("/api/sign-requests/sender", headers={"X-Sign-Token": "t"})
    assert res.status_code == 503
    assert res.json()["error"] == "not_configured"
    capture.assert_called_once()
    assert "DATABASE_URL" in capture.call_args.args[0]
    assert capture.call_args.kwargs == {"level": "error"}
    assert "DATABASE_URL" in caplog.text
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING and "borrar" in r.getMessage()]


def test_delete_me_without_a_sign_store_answers_200(fresh_wiring, monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with mock.patch.object(sentry_mod.sentry_sdk, "capture_message"):
        res = TestClient(create_app()).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert res.status_code == 200
    assert res.json() == {"deleted": 0}
