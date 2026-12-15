"""Adaptador RFC 3161 con `httpx.MockTransport`."""

import httpx
import pytest
from asn1crypto import tsp

from api.timestamp.application import TimestampUnavailable
from api.timestamp.infrastructure.rfc3161_authority import Rfc3161Authority
from api.timestamp.tests.conftest import build_response

DIGEST = bytes(range(32))
URL = "http://tsa.example.test/ts"


def echo(**options):
    """Una autoridad que responde con la huella y el nonce de la petición, salvo lo que se cambie."""
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        parsed = tsp.TimeStampReq.load(request.content)
        seen.append((request, parsed))
        nonce = options.get("nonce", parsed["nonce"].native)
        body = build_response(
            DIGEST,
            nonce,
            status=options.get("status", "granted"),
            imprint=options.get("imprint"),
            algorithm=options.get("algorithm", "sha256"),
            with_token=options.get("with_token", True),
        )
        return httpx.Response(
            options.get("code", 200), content=options.get("body", body)
        )

    return httpx.MockTransport(handler), seen


def authority(transport):
    return Rfc3161Authority(URL, transport=transport)


def test_sends_timestamp_request():
    transport, seen = echo()
    token = authority(transport).timestamp(DIGEST)
    ((request, parsed),) = seen
    assert request.method == "POST"
    assert str(request.url) == URL
    assert request.headers["content-type"] == "application/timestamp-query"
    assert parsed["version"].native == "v1"
    assert parsed["message_imprint"]["hash_algorithm"]["algorithm"].native == "sha256"
    assert parsed["message_imprint"]["hashed_message"].native == DIGEST
    assert parsed["nonce"].native is not None
    assert parsed["cert_req"].native is True
    assert token.startswith(b"\x30")  # el TimeStampToken DER


def test_the_nonce_is_random_per_request():
    transport, seen = echo()
    a = authority(transport)
    a.timestamp(DIGEST)
    a.timestamp(DIGEST)
    assert seen[0][1]["nonce"].native != seen[1][1]["nonce"].native


def test_returns_the_token_der_of_the_response():
    transport, seen = echo()
    token = authority(transport).timestamp(DIGEST)
    parsed = tsp.TimeStampResp.load(build_response(DIGEST, seen[0][1]["nonce"].native))
    assert token == parsed["time_stamp_token"].dump()


def test_accepts_granted_with_mods():
    transport, _ = echo(status="granted_with_mods")
    assert authority(transport).timestamp(DIGEST)


def refuse(request):
    raise httpx.ConnectError("rechazada", request=request)


def timeout(request):
    raise httpx.ReadTimeout("sin respuesta", request=request)


@pytest.mark.parametrize(
    "transport",
    [
        pytest.param(httpx.MockTransport(refuse), id="conexion-rechazada"),
        pytest.param(httpx.MockTransport(timeout), id="sin-respuesta-en-el-tiempo"),
        pytest.param(echo(code=500)[0], id="http-500"),
        pytest.param(echo(code=403)[0], id="http-403"),
        pytest.param(echo(code=204, body=b"")[0], id="http-no-200"),
        pytest.param(echo(status="rejection")[0], id="estado-rechazado"),
        pytest.param(echo(status="waiting")[0], id="estado-en-espera"),
        pytest.param(echo(status="revocation_warning")[0], id="estado-aviso"),
        pytest.param(echo(with_token=False)[0], id="sin-token"),
        pytest.param(echo(imprint=b"\x01" * 32)[0], id="otra-huella"),
        pytest.param(echo(algorithm="sha1")[0], id="otro-algoritmo"),
        pytest.param(echo(nonce=12345)[0], id="otro-nonce"),
        pytest.param(echo(nonce=None)[0], id="sin-nonce"),
        pytest.param(echo(body=b"no es DER")[0], id="no-es-rfc3161"),
        pytest.param(echo(body=b"")[0], id="cuerpo-vacio"),
        pytest.param(echo(body=b"\x30\x03\x02\x01\x05")[0], id="der-de-otra-cosa"),
    ],
)
def test_failures_raise_unavailable(transport):
    with pytest.raises(TimestampUnavailable):
        authority(transport).timestamp(DIGEST)


def test_the_cause_is_chained():
    with pytest.raises(TimestampUnavailable) as caught:
        authority(httpx.MockTransport(refuse)).timestamp(DIGEST)
    assert isinstance(caught.value.__cause__, httpx.ConnectError)


def test_default_timeout_is_ten_seconds():
    assert Rfc3161Authority(URL)._timeout == 10.0
