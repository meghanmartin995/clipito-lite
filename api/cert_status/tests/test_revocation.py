"""El adaptador OCSP/CRL contra un respondedor falso: sin red."""

from __future__ import annotations

import httpx
import pytest

from api.cert_status.domain import CertStatusError
from api.cert_status.tests.conftest import (
    CA_ISSUERS_URL,
    CRL_URL,
    NOT_AFTER,
    OCSP_URL,
    REVOKED_AT,
    FakeCa,
    FakeResponder,
    checker,
)


def test_good(ca):
    responder = FakeResponder(ca, "good")
    result = checker(responder).check(ca.der(ca.leaf), ca.der(ca.cert))
    assert result.status == "good"
    assert result.not_after == NOT_AFTER
    assert result.issuer_name == "AC PRUEBA Usuarios"
    assert result.revoked_at is None and result.reason is None
    [request] = responder.requests
    assert str(request.url) == OCSP_URL
    assert request.method == "POST"
    assert request.headers["content-type"] == "application/ocsp-request"


def test_revoked_with_time_and_reason(ca):
    result = checker(FakeResponder(ca, "revoked")).check(
        ca.der(ca.leaf), ca.der(ca.cert)
    )
    assert result.status == "revoked"
    assert result.revoked_at == REVOKED_AT
    assert result.reason == "superseded"


def test_unknown_from_the_responder(ca):
    result = checker(FakeResponder(ca, "unknown")).check(
        ca.der(ca.leaf), ca.der(ca.cert)
    )
    assert result.status == "unknown"


def test_timeout_is_unknown(ca):
    responder = FakeResponder(ca, error=httpx.ReadTimeout("lento"))
    result = checker(responder).check(ca.der(ca.leaf), ca.der(ca.cert))
    assert result.status == "unknown"
    assert result.not_after == NOT_AFTER


def test_garbage_is_unknown(ca):
    result = checker(FakeResponder(ca, body=b"nada")).check(
        ca.der(ca.leaf), ca.der(ca.cert)
    )
    assert result.status == "unknown"


def test_response_signed_by_another_key_is_unknown(ca):
    forged = ca.ocsp_response("revoked", signer=FakeCa())  # same names, another key
    result = checker(FakeResponder(ca, body=forged)).check(
        ca.der(ca.leaf), ca.der(ca.cert)
    )
    assert result.status == "unknown"


def test_crl_when_there_is_no_ocsp():
    ca = FakeCa(with_ocsp=False)
    responder = FakeResponder(ca, "revoked")
    result = checker(responder).check(ca.der(ca.leaf), ca.der(ca.cert))
    assert result.status == "revoked"
    assert result.revoked_at == REVOKED_AT
    assert result.reason == "superseded"
    assert [str(r.url) for r in responder.requests] == [CRL_URL]
    assert (
        checker(FakeResponder(ca, "good"))
        .check(ca.der(ca.leaf), ca.der(ca.cert))
        .status
        == "good"
    )


def test_no_ocsp_nor_crl_is_unknown_without_network():
    ca = FakeCa(with_ocsp=False, with_crl=False)
    responder = FakeResponder(ca)
    assert (
        checker(responder).check(ca.der(ca.leaf), ca.der(ca.cert)).status == "unknown"
    )
    assert responder.requests == []


@pytest.mark.parametrize(
    "url", ["ldap://ocsp.ca.example/", "file:///etc/passwd", "ftp://ocsp.ca.example/"]
)
def test_only_http_urls_are_asked(url):
    ca = FakeCa(ocsp_url=url, with_crl=False)
    responder = FakeResponder(ca)
    assert (
        checker(responder).check(ca.der(ca.leaf), ca.der(ca.cert)).status == "unknown"
    )
    assert responder.requests == []


@pytest.mark.parametrize("address", ["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1"])
def test_private_addresses_are_never_asked(ca, address):
    responder = FakeResponder(ca)
    result = checker(responder, resolver=lambda host: [address]).check(
        ca.der(ca.leaf), ca.der(ca.cert)
    )
    assert result.status == "unknown"
    assert responder.requests == []


def test_issuer_that_did_not_issue_the_leaf_is_invalid(ca):
    other = FakeCa()
    with pytest.raises(CertStatusError) as error:
        checker(FakeResponder(ca)).check(ca.der(ca.leaf), other.der(other.leaf))
    assert error.value.code == "INVALID_CERTIFICATE"


def test_bytes_that_are_not_a_certificate_are_invalid(ca):
    with pytest.raises(CertStatusError):
        checker(FakeResponder(ca)).check(b"0\x03\x02\x01\x05", ca.der(ca.cert))


def test_without_issuer_it_is_downloaded_from_the_aia(ca):
    responder = FakeResponder(ca, "revoked")
    result = checker(responder).check(ca.der(ca.leaf), None)
    assert result.status == "revoked"
    assert [str(r.url) for r in responder.requests] == [CA_ISSUERS_URL, OCSP_URL]


def test_without_issuer_a_wrong_download_is_unknown(ca):
    other = FakeCa()
    responder = FakeResponder(ca, body=other.der(other.cert))
    assert checker(responder).check(ca.der(ca.leaf), None).status == "unknown"
