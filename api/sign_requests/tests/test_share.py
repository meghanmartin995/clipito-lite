"""Envíos solo para ver y descargar (`kind: share`): crear, ver, caducar y límites."""

from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.sign_requests.application import SignRequestError
from api.sign_requests.domain import KIND_SHARE, SHARE_TTL, SHARED, digest, digest_bytes
from api.sign_requests.router import router
from api.sign_requests.tests.conftest import (
    PDF,
    SIGNED_PDF,
    Cases,
    b64,
    make_command,
    make_share,
)
from api.sign_requests.wiring import UseCases, build_use_cases, get_use_cases

CLIENT = {"X-Client-Id": "cliente-1"}


def token(value: str) -> dict:
    return {"X-Sign-Token": value}


def share_body(**changes) -> dict:
    values = {"document": b64(PDF), "document_name": "alquiler-trastero.pdf", "sender_name": "Meghan"}
    values.update(changes)
    return values


def code_of(call) -> str:
    with pytest.raises(SignRequestError) as caught:
        call()
    return caught.value.code


# ---------- casos de uso ----------


def test_share_keeps_the_document_sealed_for_seven_days(cases):
    created = cases.use_cases.share.share(make_share())
    assert created.expires_at == cases.clock.now() + SHARE_TTL == cases.clock.now() + timedelta(days=7)
    stored = cases.store.find_by_signer(digest(created.signer_token))
    assert (stored.kind, stored.status) == (KIND_SHARE, SHARED)
    assert stored.document_sha256 == digest_bytes(PDF)
    assert set(stored.sealed) == {"document", "document_name", "sender_name"}
    dump = b"".join(stored.sealed.values()) + repr(stored).encode()
    for secret in (PDF, b"Meghan", b"alquiler", created.signer_token.encode()):
        assert secret not in dump


def test_the_link_shows_name_sender_and_document(cases):
    created = cases.use_cases.share.share(make_share())
    view = cases.use_cases.find_shared.find(created.signer_token)
    assert (view.document_name, view.sender_name) == ("alquiler-trastero.pdf", "Meghan")
    assert view.expires_at == created.expires_at
    assert cases.use_cases.find_shared.find_document(created.signer_token) == PDF


def test_the_link_expires_after_seven_days_and_is_deleted(cases):
    created = cases.use_cases.share.share(make_share())
    cases.clock.advance(SHARE_TTL - timedelta(seconds=1))
    assert cases.use_cases.find_shared.find_document(created.signer_token) == PDF
    cases.clock.advance(timedelta(seconds=1))
    assert code_of(lambda: cases.use_cases.find_shared.find(created.signer_token)) == "NOT_FOUND"
    assert cases.store.find_by_signer(digest(created.signer_token)) is None


def test_a_share_is_not_signable_and_a_send_is_not_a_share(cases):
    shared = cases.use_cases.share.share(make_share())
    sent = cases.use_cases.send.send(make_command())
    assert code_of(lambda: cases.use_cases.find_for_signer.find(shared.signer_token)) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.find_for_signer.find_document(shared.signer_token)) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.sign.sign(shared.signer_token, SIGNED_PDF, consent=True)) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.decline.decline(shared.signer_token, "no")) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.find_shared.find(sent.signer_token)) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.find_shared.find(shared.sender_token)) == "NOT_FOUND"


def test_shares_and_sends_count_in_the_same_daily_limit():
    cases = Cases(limit=2)
    cases.use_cases.send.send(make_command())
    cases.use_cases.share.share(make_share())
    assert code_of(lambda: cases.use_cases.share.share(make_share())) == "RATE_LIMITED"
    other_ip_same_person = make_share(ip="9.9.9.9")
    assert code_of(lambda: cases.use_cases.share.share(other_ip_same_person)) == "RATE_LIMITED"


def test_share_refuses_what_is_not_a_pdf(cases):
    assert code_of(lambda: cases.use_cases.share.share(make_share(document=b"hola"))) == "BAD_DOCUMENT"


def test_forget_deletes_the_shares_of_the_client(cases):
    cases.use_cases.share.share(make_share())
    assert cases.use_cases.forget.forget("cliente-1") == 1


# ---------- HTTP ----------


def test_create_get_and_download_a_share(client):
    response = client.post("/api/sign-requests/share", json=share_body(), headers=CLIENT)
    assert response.status_code == 201, response.text
    created = response.json()
    assert set(created) == {"token", "expires_at"}

    info = client.get("/api/sign-requests/shared", headers=token(created["token"]))
    assert info.status_code == 200
    assert info.json() == {
        "document_name": "alquiler-trastero.pdf",
        "sender_name": "Meghan",
        "expires_at": created["expires_at"],
    }
    document = client.get("/api/sign-requests/shared/document", headers=token(created["token"]))
    assert document.status_code == 200
    assert document.headers["content-type"] == "application/pdf"
    assert document.headers["cache-control"] == "no-store"
    assert document.content == PDF


def test_an_expired_share_is_404(client, cases):
    created = client.post("/api/sign-requests/share", json=share_body(), headers=CLIENT).json()
    cases.clock.advance(timedelta(days=7))
    for path in ("/api/sign-requests/shared", "/api/sign-requests/shared/document"):
        response = client.get(path, headers=token(created["token"]))
        assert (response.status_code, response.json()["error"]) == (404, "not_found")


def test_unknown_or_missing_token_is_404(client):
    assert client.get("/api/sign-requests/shared", headers=token("nada")).status_code == 404
    assert client.get("/api/sign-requests/shared/document").status_code == 404


def test_a_share_link_is_not_a_signer_link(client):
    created = client.post("/api/sign-requests/share", json=share_body(), headers=CLIENT).json()
    response = client.get("/api/sign-requests/signer", headers=token(created["token"]))
    assert (response.status_code, response.json()["error"]) == (404, "not_found")


def test_share_shape_and_limits(client, cases):
    for changes in ({"document_name": ""}, {"sender_name": "x" * 81}, {"document_name": "x" * 201}):
        response = client.post("/api/sign-requests/share", json=share_body(**changes), headers=CLIENT)
        assert response.status_code == 422, changes
    assert client.post("/api/sign-requests/share", json=share_body()).status_code == 422
    bad = client.post("/api/sign-requests/share", json=share_body(document=b64(b"hola")), headers=CLIENT)
    assert (bad.status_code, bad.json()["error"]) == (422, "bad_document")
    cases.limit._limit = 1
    assert client.post("/api/sign-requests/share", json=share_body(), headers=CLIENT).status_code == 201
    limited = client.post("/api/sign-requests/share", json=share_body(), headers=CLIENT)
    assert (limited.status_code, limited.json()["error"]) == (429, "rate_limited")


def test_share_without_configuration_is_503(monkeypatch):
    monkeypatch.setattr("api.sign_requests.wiring.report_error", lambda message: None)
    use_cases = build_use_cases({"RENDER": "true"})
    assert isinstance(use_cases, UseCases)
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_use_cases] = lambda: use_cases
    client = TestClient(app)
    for response in (
        client.post("/api/sign-requests/share", json=share_body(), headers=CLIENT),
        client.get("/api/sign-requests/shared", headers=token("t")),
        client.get("/api/sign-requests/shared/document", headers=token("t")),
    ):
        assert (response.status_code, response.json()["error"]) == (503, "not_configured")
