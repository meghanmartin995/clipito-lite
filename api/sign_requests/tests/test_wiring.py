import logging

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.sign_requests import delete_sent_files, wiring
from api.sign_requests.application import SignNotConfigured, SignStoreUnavailable
from api.sign_requests.infrastructure.fernet_cipher import FernetCipher
from api.sign_requests.infrastructure.memory_store import MemoryStore
from api.sign_requests.infrastructure.not_configured_store import NotConfiguredStore
from api.sign_requests.infrastructure.postgres_store import PostgresStore
from api.sign_requests.infrastructure.unavailable_store import UnavailableStore
from api.sign_requests.router import router
from api.sign_requests.tests.conftest import PDF, b64
from api.sign_requests.wiring import (
    build_use_cases,
    creation_limit_from_env,
    get_use_cases,
    is_production,
    store_and_cipher_from_env,
)


def test_without_database_url_it_is_memory():
    store, _ = store_and_cipher_from_env({})
    assert isinstance(store, MemoryStore)
    store, _ = store_and_cipher_from_env({"DATABASE_URL": "  "})
    assert isinstance(store, MemoryStore)


def test_with_database_url_and_key_it_is_postgres():
    key = FernetCipher.generate_key()
    store, cipher = store_and_cipher_from_env(
        {"DATABASE_URL": "postgresql://u:p@h/db", "SIGN_STORE_KEY": key}
    )
    assert isinstance(store, PostgresStore)
    assert cipher.open(FernetCipher(key).seal(b"x")) == b"x"


def test_a_key_as_render_generates_it_encrypts_and_decrypts():
    render_key = "xK3+/9qLw0Zr8B5eT1u2VnYhJdCmPoA7sGfIk4RtU6E="  # base64 estándar, no url-safe
    store, cipher = store_and_cipher_from_env(
        {"DATABASE_URL": "postgresql://u:p@h/db", "SIGN_STORE_KEY": render_key}
    )
    assert isinstance(store, PostgresStore)
    assert cipher.open(cipher.seal(b"x")) == b"x"
    assert b"x" != cipher.seal(b"x")


@pytest.mark.parametrize("key", [None, "", "   "])
def test_database_without_a_key_stores_nothing(key, caplog):
    environ = {"DATABASE_URL": "postgresql://u:p@h/db"}
    if key is not None:
        environ["SIGN_STORE_KEY"] = key
    with caplog.at_level(logging.WARNING):
        store, _ = store_and_cipher_from_env(environ)
    assert isinstance(store, UnavailableStore)
    assert "SIGN_STORE_KEY" in caplog.text


def test_routes_answer_502_and_save_nothing_without_a_key():
    cases = build_use_cases({"DATABASE_URL": "postgresql://u:p@h/db", "SIGN_STORE_KEY": ""})
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_use_cases] = lambda: cases
    client = TestClient(app)
    response = client.post(
        "/api/sign-requests",
        json={"document": b64(PDF), "document_name": "a.pdf", "signer_name": "Laura"},
        headers={"X-Client-Id": "c"},
    )
    assert response.status_code == 502
    assert client.get("/api/sign-requests/signer", headers={"X-Sign-Token": "t"}).status_code == 502
    with pytest.raises(SignStoreUnavailable):
        cases.forget.forget("c")


def test_creation_limit_from_env(caplog):
    assert creation_limit_from_env({}) == 20
    assert creation_limit_from_env({"SIGN_LIMIT_PER_CLIENT": "5"}) == 5
    with caplog.at_level(logging.WARNING):
        assert creation_limit_from_env({"SIGN_LIMIT_PER_CLIENT": "cero"}) == 20
        assert creation_limit_from_env({"SIGN_LIMIT_PER_CLIENT": "0"}) == 20


def test_delete_sent_files_uses_the_cached_use_cases(monkeypatch):
    for name in ("DATABASE_URL", "SIGN_STORE_KEY"):
        monkeypatch.delenv(name, raising=False)
    get_use_cases.cache_clear()
    try:
        assert delete_sent_files("nadie") == 0
        assert get_use_cases() is get_use_cases()
    finally:
        get_use_cases.cache_clear()


@pytest.mark.parametrize(
    ("environ", "expected"),
    [
        ({}, False),
        ({"RENDER": "true"}, True),
        ({"RENDER": ""}, True),
        ({"APP_ENV": "production"}, True),
        ({"APP_ENV": " Production "}, True),
        ({"APP_ENV": "staging"}, False),
        ({"APP_ENV": ""}, False),
    ],
)
def test_is_production(environ, expected):
    assert is_production(environ) is expected


def test_production_without_database_url_is_not_configured(monkeypatch, caplog):
    reported = []
    monkeypatch.setattr(wiring, "report_error", reported.append)
    for environ in ({"RENDER": "true"}, {"APP_ENV": "production", "DATABASE_URL": "  "}):
        reported.clear()
        caplog.clear()
        with caplog.at_level(logging.ERROR):
            store, _ = store_and_cipher_from_env(environ)
        assert isinstance(store, NotConfiguredStore)
        assert "DATABASE_URL" in caplog.text
        assert [r.levelno for r in caplog.records] == [logging.ERROR]
        assert len(reported) == 1
        assert "DATABASE_URL" in reported[0]


def test_outside_production_without_database_url_nothing_is_reported(monkeypatch, caplog):
    reported = []
    monkeypatch.setattr(wiring, "report_error", reported.append)
    with caplog.at_level(logging.ERROR):
        store, _ = store_and_cipher_from_env({"APP_ENV": "development"})
    assert isinstance(store, MemoryStore)
    assert reported == []
    assert caplog.text == ""


def test_production_with_database_url_is_postgres(monkeypatch):
    monkeypatch.setattr(wiring, "report_error", lambda message: pytest.fail("no debe avisar"))
    store, _ = store_and_cipher_from_env(
        {"RENDER": "true", "DATABASE_URL": "postgresql://u:p@h/db", "SIGN_STORE_KEY": "k"}
    )
    assert isinstance(store, PostgresStore)


def test_not_configured_store_raises_on_every_operation():
    store = NotConfiguredStore()
    calls = [
        lambda: store.add(None),
        lambda: store.find_by_signer("x"),
        lambda: store.find_by_sender("x"),
        lambda: store.replace(None),
        lambda: store.remove("x"),
        lambda: store.remove_gone(None),
        lambda: store.remove_by_client("x"),
    ]
    for call in calls:
        with pytest.raises(SignNotConfigured):
            call()


def test_delete_sent_files_without_a_store_returns_zero(monkeypatch):
    monkeypatch.setattr(wiring, "report_error", lambda message: None)
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    get_use_cases.cache_clear()
    try:
        assert delete_sent_files("nadie") == 0
    finally:
        get_use_cases.cache_clear()
