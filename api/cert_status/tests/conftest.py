"""Dobles compartidos: una CA de prueba, un OCSP falso con httpx.MockTransport y la app real."""

from __future__ import annotations

import base64
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509 import ocsp
from cryptography.x509.oid import AuthorityInformationAccessOID, NameOID
from fastapi.testclient import TestClient

from api.cert_status.application import CheckCertStatus
from api.cert_status.infrastructure.memory_usage import MemoryUsage
from api.cert_status.infrastructure.revocation import HttpRevocationChecker
from api.cert_status.wiring import get_check_cert_status
from api.main import create_app

OCSP_URL = "http://ocsp.ca.example/ocsp"
CRL_URL = "http://crl.ca.example/ca.crl"
CA_ISSUERS_URL = "http://certs.ca.example/ca.crt"
NOW = datetime(2026, 12, 15, tzinfo=UTC)
REVOKED_AT = datetime(2026, 6, 5, 10, 0, tzinfo=UTC)
NOT_AFTER = datetime(2028, 1, 1, tzinfo=UTC)


def _name(cn: str) -> x509.Name:
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])


class FakeCa:
    """Una CA EC con su certificado y uno de firmante con OCSP y CRL en sus extensiones."""

    def __init__(
        self, *, with_ocsp: bool = True, with_crl: bool = True, ocsp_url: str = OCSP_URL
    ) -> None:
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.cert = (
            x509.CertificateBuilder()
            .subject_name(_name("AC PRUEBA Usuarios"))
            .issuer_name(_name("AC PRUEBA Usuarios"))
            .public_key(self.key.public_key())
            .serial_number(1)
            .not_valid_before(NOW - timedelta(days=365))
            .not_valid_after(NOW + timedelta(days=3650))
            .add_extension(
                x509.BasicConstraints(ca=True, path_length=None), critical=True
            )
            .sign(self.key, hashes.SHA256())
        )
        leaf_key = ec.generate_private_key(ec.SECP256R1())
        builder = (
            x509.CertificateBuilder()
            .subject_name(_name("PRUEBA ADA - 00000000T"))
            .issuer_name(self.cert.subject)
            .public_key(leaf_key.public_key())
            .serial_number(4242)
            .not_valid_before(NOW - timedelta(days=30))
            .not_valid_after(NOT_AFTER)
        )
        if with_ocsp:
            builder = builder.add_extension(
                x509.AuthorityInformationAccess(
                    [
                        x509.AccessDescription(
                            AuthorityInformationAccessOID.CA_ISSUERS,
                            x509.UniformResourceIdentifier(CA_ISSUERS_URL),
                        ),
                        x509.AccessDescription(
                            AuthorityInformationAccessOID.OCSP,
                            x509.UniformResourceIdentifier(ocsp_url),
                        ),
                    ]
                ),
                critical=False,
            )
        if with_crl:
            builder = builder.add_extension(
                x509.CRLDistributionPoints(
                    [
                        x509.DistributionPoint(
                            [x509.UniformResourceIdentifier(CRL_URL)], None, None, None
                        )
                    ]
                ),
                critical=False,
            )
        self.leaf = builder.sign(self.key, hashes.SHA256())

    def der(self, cert: x509.Certificate) -> bytes:
        return cert.public_bytes(serialization.Encoding.DER)

    def body(self) -> dict:
        return {
            "leaf": base64.b64encode(self.der(self.leaf)).decode(),
            "issuer": base64.b64encode(self.der(self.cert)).decode(),
        }

    def ocsp_response(self, status: str, *, signer: FakeCa | None = None) -> bytes:
        signer = signer or self
        cert_status = {
            "good": ocsp.OCSPCertStatus.GOOD,
            "revoked": ocsp.OCSPCertStatus.REVOKED,
            "unknown": ocsp.OCSPCertStatus.UNKNOWN,
        }[status]
        revoked = status == "revoked"
        builder = (
            ocsp.OCSPResponseBuilder()
            .add_response(
                cert=self.leaf,
                issuer=self.cert,
                algorithm=hashes.SHA1(),
                cert_status=cert_status,
                this_update=NOW,
                next_update=NOW + timedelta(days=1),
                revocation_time=REVOKED_AT if revoked else None,
                revocation_reason=x509.ReasonFlags.superseded if revoked else None,
            )
            .responder_id(ocsp.OCSPResponderEncoding.HASH, signer.cert)
        )
        return builder.sign(signer.key, hashes.SHA256()).public_bytes(
            serialization.Encoding.DER
        )

    def crl(self, *, revoked: bool) -> bytes:
        builder = (
            x509.CertificateRevocationListBuilder()
            .issuer_name(self.cert.subject)
            .last_update(datetime.now(UTC) - timedelta(hours=1))
            .next_update(datetime.now(UTC) + timedelta(days=1))
        )
        if revoked:
            builder = builder.add_revoked_certificate(
                x509.RevokedCertificateBuilder()
                .serial_number(self.leaf.serial_number)
                .revocation_date(REVOKED_AT)
                .add_extension(
                    x509.CRLReason(x509.ReasonFlags.superseded), critical=False
                )
                .build()
            )
        return builder.sign(self.key, hashes.SHA256()).public_bytes(
            serialization.Encoding.DER
        )


class FakeResponder:
    """El OCSP y la CRL de la CA: guarda las URL pedidas y responde lo configurado."""

    def __init__(
        self,
        ca: FakeCa,
        status: str = "good",
        *,
        error: Exception | None = None,
        body: bytes | None = None,
    ) -> None:
        self.ca = ca
        self.status = status
        self.error = error
        self.body = body
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.error is not None:
            raise self.error
        if self.body is not None:
            return httpx.Response(200, content=self.body)
        if str(request.url) == CA_ISSUERS_URL:
            return httpx.Response(200, content=self.ca.der(self.ca.cert))
        if str(request.url) == CRL_URL:
            return httpx.Response(
                200, content=self.ca.crl(revoked=self.status == "revoked")
            )
        parsed = ocsp.load_der_ocsp_request(request.content)
        assert parsed.serial_number == self.ca.leaf.serial_number
        return httpx.Response(200, content=self.ca.ocsp_response(self.status))


def public_resolver(host: str) -> list[str]:
    return ["93.184.216.34"]


def checker(
    responder: FakeResponder, resolver=public_resolver
) -> HttpRevocationChecker:
    return HttpRevocationChecker(
        transport=httpx.MockTransport(responder), resolver=resolver
    )


class FakeClock:
    def today(self) -> date:
        return date(2026, 12, 15)


class Setup:
    """La app real con el OCSP falso y los contadores en memoria."""

    def __init__(self, responder: FakeResponder) -> None:
        self.responder = responder
        self.usage = MemoryUsage()
        self.use_case = CheckCertStatus(checker(responder), self.usage, FakeClock())
        self.app = create_app()
        self.app.dependency_overrides[get_check_cert_status] = lambda: self.use_case
        self.client = TestClient(self.app)

    def post(self, body=None, headers: dict | None = None):
        headers = {"X-Client-Id": "client-1"} if headers is None else headers
        return self.client.post(
            "/api/cert-status",
            json=self.responder.ca.body() if body is None else body,
            headers=headers,
        )


@pytest.fixture
def ca() -> FakeCa:
    return FakeCa()
