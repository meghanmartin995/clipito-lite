"""`POST /api/cert-status` con el OCSP falso y la app real."""

from __future__ import annotations

import base64
import logging

import httpx
import pytest

from api.cert_status.domain import DAILY_LIMIT_PER_CLIENT
from api.cert_status.tests.conftest import FakeResponder, Setup


def test_good(ca):
    s = Setup(FakeResponder(ca, "good"))
    response = s.post()
    assert response.status_code == 200
    assert response.json() == {"status": "good", "notAfter": "2028-01-01T00:00:00Z"}
    assert response.headers["cache-control"] == "no-store"
    found = s.usage.find(s.use_case._clock.today(), "client-1", "testclient")
    assert (found.client, found.ip) == (1, 1)


def test_revoked(ca):
    response = Setup(FakeResponder(ca, "revoked")).post()
    assert response.status_code == 200
    assert response.json() == {
        "status": "revoked",
        "notAfter": "2028-01-01T00:00:00Z",
        "revokedAt": "2026-06-05T10:00:00Z",
        "reason": "superseded",
    }


def test_timeout_is_unknown(ca):
    response = Setup(FakeResponder(ca, error=httpx.ConnectTimeout("lento"))).post()
    assert response.status_code == 200
    assert response.json() == {"status": "unknown", "notAfter": "2028-01-01T00:00:00Z"}


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"leaf": "no-es-base64!"},
        {
            "leaf": base64.b64encode(b"hola").decode(),
            "issuer": base64.b64encode(b"hola").decode(),
        },
        {"leaf": "A" * 40000, "issuer": "A"},
        [1, 2],
    ],
)
def test_invalid_body_is_422_without_network(ca, body):
    s = Setup(FakeResponder(ca))
    response = s.post(body)
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_certificate"
    assert s.responder.requests == []


def test_missing_client_id_is_422(ca):
    assert Setup(FakeResponder(ca)).post(headers={}).status_code == 422


def test_daily_limit(ca):
    s = Setup(FakeResponder(ca))
    for _ in range(DAILY_LIMIT_PER_CLIENT):
        assert s.post().status_code == 200
    response = s.post()
    assert response.status_code == 429
    assert response.json()["error"] == "limit_reached"
    # El primer resultado queda en caché: el emisor solo recibe una pregunta.
    assert len(s.responder.requests) == 1


def test_logs_only_issuer_and_status(ca, caplog):
    s = Setup(FakeResponder(ca, "revoked"))
    with caplog.at_level(logging.INFO, logger="api.cert_status"):
        s.post()
    text = caplog.text
    assert "AC PRUEBA Usuarios" in text and "revoked" in text
    assert "PRUEBA ADA" not in text
    assert ca.body()["leaf"][:40] not in text


def test_issuer_is_optional(ca):
    s = Setup(FakeResponder(ca, "good"))
    response = s.post({"leaf": ca.body()["leaf"]})
    assert response.status_code == 200
    assert response.json()["status"] == "good"


def test_usage_is_counted_when_the_issuer_times_out(ca):
    s = Setup(FakeResponder(ca, error=httpx.ReadTimeout("lento")))
    assert s.post().json()["status"] == "unknown"
    found = s.usage.find(s.use_case._clock.today(), "client-1", "testclient")
    assert (found.client, found.ip) == (1, 1)
