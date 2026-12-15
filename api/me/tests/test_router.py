"""`DELETE /api/me`: borra los envíos del id y no toca Langfuse."""

import socket

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import sign_requests
from api.me import router as module
from api.me.router import router


def make_client():
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


@pytest.fixture
def use_cases():
    """Casos de uso de los envíos con un almacén en memoria nuevo en cada test."""
    sign_requests.get_use_cases.cache_clear()
    yield sign_requests.get_use_cases()
    sign_requests.get_use_cases.cache_clear()


def test_deletes_the_sends_of_the_id_only(use_cases):
    use_cases.request_phone.request("abc", "1.2.3.4")
    use_cases.request_phone.request("abc", "1.2.3.4")
    other = use_cases.request_phone.request("other", "1.2.3.4")
    response = make_client().delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 2}
    assert use_cases.find_for_signer.find(other.signer_token).status == "waiting"
    again = make_client().delete("/api/me", headers={"X-Client-Id": "abc"})
    assert again.json() == {"deleted": 0}


def test_client_id_is_trimmed(use_cases):
    use_cases.request_phone.request("abc", "1.2.3.4")
    response = make_client().delete("/api/me", headers={"X-Client-Id": "  abc "})
    assert response.json() == {"deleted": 1}


def test_no_sends_returns_zero(use_cases):
    response = make_client().delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 0}


@pytest.mark.parametrize("headers", [{}, {"X-Client-Id": ""}, {"X-Client-Id": "   "}])
def test_missing_client_id_is_400(use_cases, headers):
    sent = use_cases.request_phone.request("abc", "1.2.3.4")
    response = make_client().delete("/api/me", headers=headers)
    assert response.status_code == 400
    assert use_cases.find_for_signer.find(sent.signer_token).status == "waiting"


def test_never_calls_langfuse(use_cases, monkeypatch):
    # Con las claves puestas, ninguna conexión sale de la API.
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk-test")
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-test")
    monkeypatch.setenv("LANGFUSE_HOST", "https://lf.example.com")

    def no_network(*args, **kwargs):
        raise AssertionError("DELETE /api/me no sale a la red")

    monkeypatch.setattr(socket, "create_connection", no_network)
    monkeypatch.setattr(socket.socket, "connect", no_network)
    use_cases.request_phone.request("abc", "1.2.3.4")
    response = make_client().delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 1}


def test_the_router_has_no_langfuse_dependency():
    assert not hasattr(module, "get_langfuse_client")
    with pytest.raises(ModuleNotFoundError):
        __import__("api.me.langfuse")


def test_delete_sent_files_is_called_with_the_id(monkeypatch):
    calls = []
    monkeypatch.setattr(
        module, "delete_sent_files", lambda client_id: calls.append(client_id) or 3
    )
    response = make_client().delete("/api/me", headers={"X-Client-Id": "abc"})
    assert calls == ["abc"]
    assert response.json() == {"deleted": 3}


def test_delete_sent_files_finds_nothing_to_delete_without_sends(use_cases):
    assert sign_requests.delete_sent_files("abc") == 0


def test_main_app_includes_the_router_by_itself(use_cases):
    from api.main import app

    response = TestClient(app).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 0}
    assert TestClient(app).delete("/api/me").status_code == 400


def test_unavailable_sign_store_is_502(monkeypatch):
    from api.sign_requests import SignStoreUnavailable

    def fail(client_id):
        raise SignStoreUnavailable("secreto interno")

    monkeypatch.setattr(module, "delete_sent_files", fail)
    response = make_client().delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 502
    assert "secreto" not in response.text
