"""El adaptador OCSP/CRL contra un respondedor falso: sin red."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable

import httpcore
import httpx
import pytest

from api.cert_status.domain import CertStatusError
from api.cert_status.infrastructure.revocation import (
    MAX_CONCURRENT_CHECKS,
    MAX_CRL_BYTES,
    HttpRevocationChecker,
)
from api.cert_status.tests.conftest import (
    CA_ISSUERS_URL,
    CRL_URL,
    NOT_AFTER,
    OCSP_URL,
    REVOKED_AT,
    FakeCa,
    FakeResponder,
    checker,
    public_resolver,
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


# --- Red fijada a la IP comprobada, plazo total, huecos y caché (#227, #228) ---

PUBLIC_IP = "93.184.216.34"


def _http(body: bytes, length: int | None = None) -> bytes:
    size = len(body) if length is None else length
    return b"HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n" % size + body


class FakeStream(httpcore.NetworkStream):
    """Un socket falso: guarda lo escrito y devuelve las lecturas de `reads`, una a una."""

    def __init__(self, network: FakeNetwork, reads: Callable[..., bytes]) -> None:
        self.network = network
        self.reads = reads
        self.written = bytearray()

    def read(self, max_bytes: int, timeout: float | None = None) -> bytes:
        self.network.read_timeouts.append(timeout)
        return self.reads(timeout)

    def write(self, buffer: bytes, timeout: float | None = None) -> None:
        self.written += buffer
        self.network.written += buffer

    def close(self) -> None:
        pass

    def start_tls(self, ssl_context, server_hostname=None, timeout=None):
        self.network.tls_names.append(server_hostname)
        return self


class FakeNetwork(httpcore.NetworkBackend):
    """Los sockets de httpcore: apunta a qué IP y puerto conecta y sirve respuestas fijas."""

    def __init__(self, *responses: bytes | Callable[..., bytes]) -> None:
        self.responses = list(responses)
        self.connections: list[tuple[str, int]] = []
        self.tls_names: list[str | None] = []
        self.read_timeouts: list[float | None] = []
        self.written = bytearray()

    def connect_tcp(
        self, host, port, timeout=None, local_address=None, socket_options=None
    ):
        self.connections.append((host, port))
        response = self.responses.pop(0)
        if callable(response):
            return FakeStream(self, response)
        chunks = [response, b""]
        return FakeStream(self, lambda timeout: chunks.pop(0) if chunks else b"")


class RebindingResolver:
    """La primera vez da una IP pública; después, loopback (DNS rebinding con TTL 0)."""

    def __init__(self) -> None:
        self.calls: list[str] = []

    def __call__(self, host: str) -> list[str]:
        self.calls.append(host)
        return [PUBLIC_IP] if len(self.calls) == 1 else ["127.0.0.1"]


def pinned(network: FakeNetwork, resolver=public_resolver, **kwargs):
    return HttpRevocationChecker(resolver=resolver, network=network, **kwargs)


def test_connects_to_the_checked_ip_with_the_original_host(ca):
    network = FakeNetwork(_http(ca.ocsp_response("good")))
    resolver = RebindingResolver()
    result = pinned(network, resolver).check(ca.der(ca.leaf), ca.der(ca.cert))
    assert result.status == "good"
    assert network.connections == [(PUBLIC_IP, 80)]
    assert resolver.calls == ["ocsp.ca.example"]
    assert b"Host: ocsp.ca.example\r\n" in network.written


def test_https_keeps_the_name_for_sni_and_certificate_check():
    ca = FakeCa(ocsp_url="https://ocsp.ca.example/ocsp", with_crl=False)
    network = FakeNetwork(_http(ca.ocsp_response("good")))
    result = pinned(network).check(ca.der(ca.leaf), ca.der(ca.cert))
    assert result.status == "good"
    assert network.connections == [(PUBLIC_IP, 443)]
    assert network.tls_names == ["ocsp.ca.example"]


def test_rebinding_between_fetches_never_reaches_loopback(ca):
    network = FakeNetwork(_http(ca.der(ca.cert)), _http(ca.ocsp_response("good")))
    resolver = RebindingResolver()
    result = pinned(network, resolver).check(ca.der(ca.leaf), None)
    assert result.status == "unknown"
    assert resolver.calls == ["certs.ca.example", "ocsp.ca.example"]
    assert network.connections == [(PUBLIC_IP, 80)]


@pytest.mark.parametrize(
    "url",
    [
        "http://ocsp.ca.example:8080/ocsp",
        "http://ocsp.ca.example:22/",
        "https://ocsp.ca.example:6379/",
        "http://ocsp.ca.example:99999/",
    ],
)
def test_only_ports_80_and_443(url):
    ca = FakeCa(ocsp_url=url, with_crl=False)
    network = FakeNetwork()
    assert pinned(network).check(ca.der(ca.leaf), ca.der(ca.cert)).status == "unknown"
    assert network.connections == []


def test_a_server_that_dribbles_bytes_is_cut_at_the_deadline(ca):
    sent = [False]

    def dribble(timeout):
        if not sent[0]:
            sent[0] = True
            return b"HTTP/1.1 200 OK\r\nContent-Length: 100000\r\n\r\n"
        time.sleep(0.05)
        return b"x"

    network = FakeNetwork(dribble)
    started = time.monotonic()
    result = pinned(network, deadline=0.4).check(ca.der(ca.leaf), ca.der(ca.cert))
    assert result.status == "unknown"
    assert time.monotonic() - started < 1.0


def test_a_silent_server_waits_no_longer_than_the_deadline(ca):
    def silent(timeout):
        time.sleep(timeout)
        raise httpcore.ReadTimeout("nada")

    network = FakeNetwork(silent)
    started = time.monotonic()
    result = pinned(network, timeout=5.0, deadline=0.3).check(
        ca.der(ca.leaf), ca.der(ca.cert)
    )
    assert result.status == "unknown"
    assert time.monotonic() - started < 1.0
    assert all(t is not None and t <= 0.3 for t in network.read_timeouts)


def test_at_most_four_checks_at_a_time(ca):
    entered = threading.Semaphore(0)
    release = threading.Event()

    def slow(request: httpx.Request) -> httpx.Response:
        entered.release()
        release.wait(5)
        return httpx.Response(200, content=ca.ocsp_response("good"))

    checker_ = HttpRevocationChecker(
        transport=httpx.MockTransport(slow), resolver=public_resolver
    )
    results: list[str] = []
    threads = [
        threading.Thread(
            target=lambda: results.append(
                checker_.check(ca.der(ca.leaf), ca.der(ca.cert)).status
            )
        )
        for _ in range(MAX_CONCURRENT_CHECKS)
    ]
    for thread in threads:
        thread.start()
    for _ in threads:
        assert entered.acquire(timeout=5)
    started = time.monotonic()
    other = FakeCa()
    assert checker_.check(other.der(other.leaf), other.der(other.cert)).status == (
        "unknown"
    )
    assert time.monotonic() - started < 0.5
    release.set()
    for thread in threads:
        thread.join(5)
    assert results == ["good"] * MAX_CONCURRENT_CHECKS


def test_results_are_cached_by_issuer_key_and_serial(ca):
    responder = FakeResponder(ca, "revoked")
    checker_ = checker(responder)
    for _ in range(3):
        assert checker_.check(ca.der(ca.leaf), ca.der(ca.cert)).status == "revoked"
    assert len(responder.requests) == 1
    # Mismo nombre de emisor y mismo número de serie, otra clave: no sale de la caché.
    forged = FakeCa()
    assert forged.leaf.serial_number == ca.leaf.serial_number
    assert checker_.check(forged.der(forged.leaf), forged.der(forged.cert)).status == (
        "unknown"
    )
    assert len(responder.requests) == 2


def test_unknown_is_not_cached(ca):
    responder = FakeResponder(ca, "unknown")
    checker_ = checker(responder)
    checker_.check(ca.der(ca.leaf), ca.der(ca.cert))
    checker_.check(ca.der(ca.leaf), ca.der(ca.cert))
    assert len(responder.requests) == 2


def test_the_cache_expires(ca):
    responder = FakeResponder(ca, "good")
    checker_ = HttpRevocationChecker(
        transport=httpx.MockTransport(responder),
        resolver=public_resolver,
        cache_seconds=0.05,
    )
    checker_.check(ca.der(ca.leaf), ca.der(ca.cert))
    time.sleep(0.1)
    checker_.check(ca.der(ca.leaf), ca.der(ca.cert))
    assert len(responder.requests) == 2


def test_crl_larger_than_the_cap_is_unknown():
    ca = FakeCa(with_ocsp=False)
    responder = FakeResponder(ca, body=b"0" * (MAX_CRL_BYTES + 1))
    assert checker(responder).check(ca.der(ca.leaf), ca.der(ca.cert)).status == (
        "unknown"
    )
