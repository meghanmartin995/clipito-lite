import json
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.sign_requests.domain import MAX_DOCUMENT_BYTES
from api.sign_requests.router import (
    DECLINE_BODY_BYTES,
    SEND_BODY_BYTES,
    SIGN_BODY_BYTES,
    SIGNATURE_BODY_BYTES,
    _base64_length,
    router,
)
from api.sign_requests.tests.conftest import (
    PDF,
    PNG,
    SIGNED_PDF,
    STAMP,
    Cases,
    FakeTimestamper,
    b64,
)
from api.sign_requests.wiring import UseCases, build_use_cases, get_use_cases

CLIENT = {"X-Client-Id": "cliente-1"}


def body(**changes):
    values = {
        "document": b64(PDF),
        "document_name": "alquiler-trastero.pdf",
        "signer_name": "Laura",
        "sender_name": "Meghan",
        "spot": {"page": 2, "x": 10, "y": 80},
        "blanks": [{"page": 1, "kind": "text", "x": 50, "y": 60, "w": 120, "size": 11}],
    }
    values.update(changes)
    return values


def make_client(cases: Cases) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_use_cases] = lambda: cases.use_cases
    return TestClient(app)


def token(value: str) -> dict:
    return {"X-Sign-Token": value}


def create(client, **changes) -> dict:
    response = client.post("/api/sign-requests", json=body(**changes), headers=CLIENT)
    assert response.status_code == 201, response.text
    return response.json()


def test_create_returns_two_tokens_and_expiry(client):
    created = create(client)
    assert set(created) == {"signer_token", "sender_token", "expires_at"}
    assert created["signer_token"] != created["sender_token"]


def test_signer_reads_then_downloads_the_original(client):
    created = create(client)
    read = client.get("/api/sign-requests/signer", headers=token(created["signer_token"]))
    assert read.status_code == 200
    data = read.json()
    assert data["signer_name"] == "Laura"
    assert data["sender_name"] == "Meghan"
    assert data["spot"] == {"page": 2, "x": 10.0, "y": 80.0}
    assert data["blanks"][0]["kind"] == "text"
    assert "signer_token" not in read.text
    document = client.get(
        "/api/sign-requests/signer/document", headers=token(created["signer_token"])
    )
    assert document.headers["content-type"] == "application/pdf"
    assert document.headers["cache-control"] == "no-store"
    assert document.content == PDF


def test_full_signing_flow(client):
    created = create(client)
    signer, sender = token(created["signer_token"]), token(created["sender_token"])
    signed = client.post(
        "/api/sign-requests/signer/sign",
        json={"document": b64(SIGNED_PDF), "consent": True},
        headers=signer,
    )
    assert signed.status_code == 200
    assert set(signed.json()) == {"signed_at", "document_sha256", "signed_sha256", "timestamp"}
    assert signed.json()["timestamp"] is None
    state = client.get("/api/sign-requests/sender", headers=sender).json()
    assert state["status"] == "signed"
    assert state["record"]["signer_name"] == "Laura"
    assert state["record"]["signed_sha256"] == signed.json()["signed_sha256"]
    assert state["record"]["timestamp"] is None
    pdf = client.get("/api/sign-requests/sender/document", headers=sender)
    assert pdf.content == SIGNED_PDF


def test_decline_flow(client):
    created = create(client)
    response = client.post(
        "/api/sign-requests/signer/decline",
        json={"reason": "No es lo acordado"},
        headers=token(created["signer_token"]),
    )
    assert response.status_code == 200
    state = client.get("/api/sign-requests/sender", headers=token(created["sender_token"])).json()
    assert (state["status"], state["reason"], state["record"]) == (
        "declined",
        "No es lo acordado",
        None,
    )


def test_decline_without_reason_and_reason_too_long(client):
    created = create(client)
    signer = token(created["signer_token"])
    too_long = client.post(
        "/api/sign-requests/signer/decline", json={"reason": "x" * 501}, headers=signer
    )
    assert too_long.status_code == 422
    ok = client.post("/api/sign-requests/signer/decline", json={}, headers=signer)
    assert ok.status_code == 200


def test_unknown_token_is_404_not_found(client):
    for method, path in (
        ("get", "/api/sign-requests/signer"),
        ("get", "/api/sign-requests/signer/document"),
        ("get", "/api/sign-requests/sender"),
        ("get", "/api/sign-requests/sender/document"),
        ("post", "/api/sign-requests/sender/signature"),
    ):
        response = getattr(client, method)(path, headers=token("no-existe"))
        assert response.status_code == 404, path
        assert response.json()["error"] == "not_found"
    missing = client.get("/api/sign-requests/signer")
    assert missing.status_code == 404


def test_expired_request_is_404(client, cases):
    created = create(client)
    cases.clock.advance(timedelta(days=31))
    response = client.get("/api/sign-requests/signer", headers=token(created["signer_token"]))
    assert (response.status_code, response.json()["error"]) == (404, "not_found")


def test_second_answer_is_409_already_answered(client):
    created = create(client)
    signer = token(created["signer_token"])
    client.post("/api/sign-requests/signer/sign", json={"document": b64(SIGNED_PDF), "consent": True}, headers=signer)
    again = client.post(
        "/api/sign-requests/signer/sign", json={"document": b64(SIGNED_PDF), "consent": True}, headers=signer
    )
    assert (again.status_code, again.json()["error"]) == (409, "already_answered")
    decline = client.post("/api/sign-requests/signer/decline", json={}, headers=signer)
    assert (decline.status_code, decline.json()["error"]) == (409, "already_answered")


def test_signed_document_before_signing_is_409_not_signed(client):
    created = create(client)
    response = client.get(
        "/api/sign-requests/sender/document", headers=token(created["sender_token"])
    )
    assert (response.status_code, response.json()["error"]) == (409, "not_signed")


def test_bad_documents_are_422(client):
    not_pdf = client.post(
        "/api/sign-requests", json=body(document=b64(b"texto")), headers=CLIENT
    )
    assert (not_pdf.status_code, not_pdf.json()["error"]) == (422, "bad_document")
    broken = client.post("/api/sign-requests", json=body(document="%%%"), headers=CLIENT)
    assert (broken.status_code, broken.json()["error"]) == (422, "bad_document")
    huge = client.post(
        "/api/sign-requests",
        json=body(document=b64(PDF + b"0" * (10 * 1024 * 1024))),
        headers=CLIENT,
    )
    assert (huge.status_code, huge.json()["error"]) == (422, "too_large")


def test_huge_base64_is_refused_before_decoding(client):
    just_over = "A" * (_base64_length(MAX_DOCUMENT_BYTES) + 4)
    response = client.post(
        "/api/sign-requests", json=body(document=just_over), headers=CLIENT
    )
    assert (response.status_code, response.json()["error"]) == (422, "too_large")


@pytest.mark.parametrize(
    ("path", "limit", "field"),
    [
        ("/api/sign-requests", SEND_BODY_BYTES, "document"),
        ("/api/sign-requests/share", SEND_BODY_BYTES, "document"),
        ("/api/sign-requests/signer/sign", SIGN_BODY_BYTES, "document"),
        ("/api/sign-requests/signer/signature", SIGNATURE_BODY_BYTES, "png"),
        ("/api/sign-requests/signer/decline", DECLINE_BODY_BYTES, "reason"),
    ],
)
def test_body_over_its_cap_is_413_before_reading_it(client, path, limit, field):
    content = json.dumps({field: "A" * limit}).encode()
    response = client.post(
        path,
        content=content,
        headers={**CLIENT, **token("t"), "Content-Type": "application/json"},
    )
    assert response.status_code == 413


def test_declared_length_over_the_cap_is_413(client):
    def chunks():
        yield b"{}"

    response = client.post(
        "/api/sign-requests",
        content=chunks(),
        headers={
            **CLIENT,
            "Content-Type": "application/json",
            "Content-Length": str(SEND_BODY_BYTES + 1),
        },
    )
    assert response.status_code == 413


def test_shape_is_validated(client):
    for changes in (
        {"signer_name": ""},
        {"signer_name": "   "},
        {"signer_name": "x" * 81},
        {"sender_name": "x" * 81},
        {"document_name": ""},
        {"blanks": [body()["blanks"][0]] * 21},
        {"spot": {"page": 0, "x": 1, "y": 1}},
    ):
        response = client.post("/api/sign-requests", json=body(**changes), headers=CLIENT)
        assert response.status_code == 422, changes
    no_client = client.post("/api/sign-requests", json=body())
    assert no_client.status_code == 422


def test_rate_limit_is_429(client, cases):
    cases.limit._limit = 1
    create(client)
    response = client.post("/api/sign-requests", json=body(), headers=CLIENT)
    assert (response.status_code, response.json()["error"]) == (429, "rate_limited")


def test_phone_signature_flow(client):
    response = client.post("/api/sign-requests/phone", headers=CLIENT)
    assert response.status_code == 201
    created = response.json()
    signer, sender = token(created["signer_token"]), token(created["sender_token"])
    assert client.get("/api/sign-requests/signer", headers=signer).json()["kind"] == "signature"
    early = client.post("/api/sign-requests/sender/signature", headers=sender)
    assert (early.status_code, early.json()["error"]) == (409, "not_signed")
    sent = client.post("/api/sign-requests/signer/signature", json={"png": b64(PNG)}, headers=signer)
    assert sent.status_code == 200
    collected = client.post("/api/sign-requests/sender/signature", headers=sender)
    assert collected.json() == {"png": b64(PNG)}
    gone = client.post("/api/sign-requests/sender/signature", headers=sender)
    assert gone.status_code == 404


def test_phone_signature_must_be_a_small_png(client):
    created = client.post("/api/sign-requests/phone", headers=CLIENT).json()
    signer = token(created["signer_token"])
    bad = client.post("/api/sign-requests/signer/signature", json={"png": b64(b"GIF")}, headers=signer)
    assert (bad.status_code, bad.json()["error"]) == (422, "bad_document")
    big = client.post(
        "/api/sign-requests/signer/signature",
        json={"png": b64(PNG + b"0" * 300 * 1024)},
        headers=signer,
    )
    assert (big.status_code, big.json()["error"]) == (422, "too_large")


def test_store_failure_is_generic_502(client, cases, monkeypatch):
    from api.sign_requests.application import SignStoreUnavailable

    def fail(*args):
        raise SignStoreUnavailable("conexión postgres://usuario:clave@host/db") from OSError("x")

    monkeypatch.setattr(cases.store, "remove_gone", fail)
    response = client.post("/api/sign-requests", json=body(), headers=CLIENT)
    assert response.status_code == 502
    assert "postgres" not in response.text and "clave" not in response.text
    for path in ("/api/sign-requests/signer", "/api/sign-requests/sender"):
        assert client.get(path, headers=token("t")).status_code == 502


def test_error_bodies_carry_no_tokens_names_or_documents(client):
    created = create(client)
    response = client.get("/api/sign-requests/signer", headers=token("otro"))
    assert response.json() == {"detail": "El enlace no existe o ha caducado", "error": "not_found"}
    assert created["signer_token"] not in response.text


def test_main_app_includes_the_router_and_allows_the_header():
    from fastapi.testclient import TestClient

    from api.main import app

    assert "/api/sign-requests" in app.openapi()["paths"]
    preflight = TestClient(app).options(
        "/api/sign-requests/signer",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "X-Sign-Token",
        },
    )
    assert preflight.status_code == 200
    assert "x-sign-token" in preflight.headers["access-control-allow-headers"].lower()


@pytest.fixture
def not_configured_client(monkeypatch) -> TestClient:
    monkeypatch.setattr("api.sign_requests.wiring.report_error", lambda message: None)
    cases = build_use_cases({"RENDER": "true"})
    assert isinstance(cases, UseCases)
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_use_cases] = lambda: cases
    return TestClient(app)


def test_not_configured_answers_503(not_configured_client):
    client = not_configured_client
    signer = token("t")
    responses = [
        client.post("/api/sign-requests", json=body(), headers=CLIENT),
        client.post("/api/sign-requests/phone", headers=CLIENT),
        client.get("/api/sign-requests/signer", headers=signer),
        client.get("/api/sign-requests/sender", headers=signer),
        client.post("/api/sign-requests/signer/sign", json={"document": b64(SIGNED_PDF), "consent": True}, headers=signer),
        client.get("/api/sign-requests/signer/document", headers=signer),
        client.post("/api/sign-requests/signer/signature", json={"png": b64(PNG)}, headers=signer),
        client.post("/api/sign-requests/signer/decline", json={"reason": "no"}, headers=signer),
        client.get("/api/sign-requests/sender/document", headers=signer),
        client.post("/api/sign-requests/sender/signature", headers=signer),
    ]
    for response in responses:
        assert response.status_code == 503, response.text
        assert response.json()["error"] == "not_configured"
        assert "DATABASE_URL" not in response.text


def test_signing_returns_the_timestamp_to_signer_and_sender():
    stamped = Cases(timestamper=FakeTimestamper())
    client = make_client(stamped)
    created = create(client)
    signed = client.post(
        "/api/sign-requests/signer/sign",
        json={"document": b64(SIGNED_PDF), "consent": True},
        headers=token(created["signer_token"]),
    ).json()
    expected = {
        "token": b64(STAMP.token),
        "time": STAMP.time.isoformat(),
        "authority": "tsa.example.test",
    }
    assert signed["timestamp"] == expected
    state = client.get("/api/sign-requests/sender", headers=token(created["sender_token"])).json()
    assert state["record"]["timestamp"] == expected


def test_signing_without_authority_answers_200_with_null_timestamp():
    failing = Cases(timestamper=FakeTimestamper(error=TimeoutError()))
    client = make_client(failing)
    created = create(client)
    signed = client.post(
        "/api/sign-requests/signer/sign",
        json={"document": b64(SIGNED_PDF), "consent": True},
        headers=token(created["signer_token"]),
    )
    assert signed.status_code == 200
    assert signed.json()["timestamp"] is None
    state = client.get("/api/sign-requests/sender", headers=token(created["sender_token"])).json()
    assert (state["status"], state["record"]["timestamp"]) == ("signed", None)


def test_signing_without_consent_is_422_and_nothing_is_signed(client):
    created = create(client)
    signer = token(created["signer_token"])
    for extra in ({}, {"consent": False}):
        refused = client.post(
            "/api/sign-requests/signer/sign",
            json={"document": b64(SIGNED_PDF), **extra},
            headers=signer,
        )
        assert refused.status_code == 422
        assert refused.json()["error"] == "consent_required"
    state = client.get("/api/sign-requests/sender", headers=token(created["sender_token"])).json()
    assert state["status"] == "waiting"


def test_record_carries_the_history_with_ip_and_browser(client):
    created = create(client)
    signer = token(created["signer_token"])
    phone = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1"}
    assert client.get("/api/sign-requests/signer", headers={**signer, **phone}).status_code == 200
    client.get("/api/sign-requests/signer", headers={**signer, "User-Agent": "otro"})
    client.post(
        "/api/sign-requests/signer/sign",
        json={"document": b64(SIGNED_PDF), "consent": True},
        headers={**signer, **phone},
    )
    record = client.get(
        "/api/sign-requests/sender", headers=token(created["sender_token"])
    ).json()["record"]
    events = record["events"]
    assert [e["type"] for e in events] == ["sent", "opened", "consent", "signed"]
    assert (events[0]["ip"], events[0]["user_agent"]) == ("", "")
    for event in events[1:]:
        assert event["ip"] == "testclient"
        assert event["user_agent"] == phone["User-Agent"]
        assert event["at"].endswith("+00:00")
