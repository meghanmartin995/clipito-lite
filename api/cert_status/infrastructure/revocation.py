"""Revocación por HTTP: OCSP del emisor (RFC 6960) o, si el certificado no trae OCSP, su CRL.

Solo se piden las URL http(s) que trae el propio certificado (AIA y CRL DP), sin redirecciones,
con 5 s de plazo y nunca a una dirección privada. Cualquier fallo de red o una respuesta que no
se puede comprobar es `unknown`: quien firma decide qué hacer con eso.
"""

from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from urllib.parse import urlparse

import httpx
from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from cryptography.x509 import ocsp
from cryptography.x509.oid import (
    AuthorityInformationAccessOID,
    ExtendedKeyUsageOID,
    NameOID,
)

from api.cert_status.domain import CertStatus, invalid_certificate

TIMEOUT_SECONDS = 5.0
MAX_OCSP_BYTES = 64 * 1024
MAX_CRL_BYTES = 10 * 1024 * 1024
MAX_ISSUER_BYTES = 16 * 1024
_OCSP_REQUEST = "application/ocsp-request"

Resolver = Callable[[str], Iterable[str]]


class _Unchecked(Exception):
    """No se pudo saber el estado: red, URL no permitida o respuesta que no se puede comprobar."""


def _resolve(host: str) -> list[str]:
    return [info[4][0] for info in socket.getaddrinfo(host, None)]


def _issuer_name(cert: x509.Certificate) -> str:
    names = cert.issuer.get_attributes_for_oid(NameOID.COMMON_NAME)
    value = names[0].value if names else cert.issuer.rfc4514_string()
    return value if isinstance(value, str) else value.decode("utf-8", "replace")


def _uris(names: Iterable[x509.GeneralName]) -> list[str]:
    return [n.value for n in names if isinstance(n, x509.UniformResourceIdentifier)]


def _aia_urls(cert: x509.Certificate, method: x509.ObjectIdentifier) -> list[str]:
    try:
        aia = cert.extensions.get_extension_for_class(x509.AuthorityInformationAccess)
    except x509.ExtensionNotFound:
        return []
    return [
        url
        for d in aia.value
        if d.access_method == method
        for url in _uris([d.access_location])
        if _is_http(url)
    ]


def _crl_urls(cert: x509.Certificate) -> list[str]:
    try:
        points = cert.extensions.get_extension_for_class(x509.CRLDistributionPoints)
    except x509.ExtensionNotFound:
        return []
    return [
        url for p in points.value for url in _uris(p.full_name or []) if _is_http(url)
    ]


def _is_http(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and bool(parsed.hostname)


def _verify_signature(
    public_key: object,
    signature: bytes,
    data: bytes,
    algorithm: hashes.HashAlgorithm | None,
) -> None:
    if algorithm is None:
        raise _Unchecked("algoritmo de firma no admitido")
    try:
        if isinstance(public_key, rsa.RSAPublicKey):
            public_key.verify(signature, data, padding.PKCS1v15(), algorithm)
        elif isinstance(public_key, ec.EllipticCurvePublicKey):
            public_key.verify(signature, data, ec.ECDSA(algorithm))
        else:
            raise _Unchecked("tipo de clave no admitido")
    except InvalidSignature as error:
        raise _Unchecked("firma no válida") from error


def _signer_of(
    response: ocsp.OCSPResponse, issuer: x509.Certificate
) -> x509.Certificate:
    """El emisor, o un respondedor delegado que el emisor firmó para OCSP (RFC 6960 4.2.2.2)."""
    if _responder_is(response, issuer):
        return issuer
    for cert in response.certificates:
        if not _responder_is(response, cert) or cert.issuer != issuer.subject:
            continue
        try:
            cert.verify_directly_issued_by(issuer)
            usages = cert.extensions.get_extension_for_class(
                x509.ExtendedKeyUsage
            ).value
        except (ValueError, TypeError, InvalidSignature, x509.ExtensionNotFound):
            continue
        if ExtendedKeyUsageOID.OCSP_SIGNING in usages:
            return cert
    raise _Unchecked("respondedor desconocido")


def _responder_is(response: ocsp.OCSPResponse, cert: x509.Certificate) -> bool:
    if response.responder_name is not None:
        return response.responder_name == cert.subject
    # ResponderID byKey: SHA-1 de la clave pública, la misma huella que el SubjectKeyIdentifier.
    key_id = x509.SubjectKeyIdentifier.from_public_key(cert.public_key()).digest  # type: ignore[arg-type]
    return response.responder_key_hash == key_id


class HttpRevocationChecker:
    def __init__(
        self,
        timeout: float = TIMEOUT_SECONDS,
        transport: httpx.BaseTransport | None = None,
        resolver: Resolver = _resolve,
    ) -> None:
        self._timeout = timeout
        self._transport = transport
        self._resolver = resolver

    def check(self, leaf: bytes, issuer: bytes | None) -> CertStatus:
        try:
            cert = x509.load_der_x509_certificate(leaf)
            issuer_cert = (
                None if issuer is None else x509.load_der_x509_certificate(issuer)
            )
        except ValueError as error:
            raise invalid_certificate() from error
        if issuer_cert is not None and cert.issuer != issuer_cert.subject:
            raise invalid_certificate()
        base = CertStatus("unknown", cert.not_valid_after_utc, _issuer_name(cert))
        try:
            if issuer_cert is None:
                issuer_cert = self._download_issuer(cert)
            ocsp_urls = _aia_urls(cert, AuthorityInformationAccessOID.OCSP)
            if ocsp_urls:
                return self._ocsp(ocsp_urls[0], cert, issuer_cert, base)
            crl_urls = _crl_urls(cert)
            if crl_urls:
                return self._crl(crl_urls[0], cert, issuer_cert, base)
        except _Unchecked:
            return base
        return base

    def _allowed(self, url: str) -> None:
        host = urlparse(url).hostname or ""
        try:
            addresses = [ipaddress.ip_address(a) for a in self._resolver(host)]
        except (OSError, ValueError) as error:
            raise _Unchecked("host no resuelto") from error
        if not addresses or not all(a.is_global for a in addresses):
            raise _Unchecked("dirección no permitida")

    def _fetch(self, method: str, url: str, limit: int, **kwargs: object) -> bytes:
        self._allowed(url)
        try:
            with (
                httpx.Client(
                    transport=self._transport,
                    timeout=self._timeout,
                    follow_redirects=False,
                ) as client,
                client.stream(method, url, **kwargs) as response,
            ):
                if response.status_code != 200:
                    raise _Unchecked(f"respondió {response.status_code}")
                body = bytearray()
                for chunk in response.iter_bytes():
                    body += chunk
                    if len(body) > limit:
                        raise _Unchecked("respuesta demasiado grande")
                return bytes(body)
        except httpx.HTTPError as error:
            raise _Unchecked("sin respuesta") from error

    def _download_issuer(self, cert: x509.Certificate) -> x509.Certificate:
        """El certificado del emisor desde la AIA (caIssuers), DER o PEM, firmante del de `cert`."""
        for url in _aia_urls(cert, AuthorityInformationAccessOID.CA_ISSUERS):
            body = self._fetch("GET", url, MAX_ISSUER_BYTES)
            try:
                found = (
                    x509.load_pem_x509_certificate(body)
                    if body.lstrip().startswith(b"-----")
                    else x509.load_der_x509_certificate(body)
                )
                cert.verify_directly_issued_by(found)
            except (ValueError, TypeError, InvalidSignature) as error:
                raise _Unchecked("emisor no válido") from error
            return found
        raise _Unchecked("sin emisor")

    def _ocsp(
        self,
        url: str,
        cert: x509.Certificate,
        issuer: x509.Certificate,
        base: CertStatus,
    ) -> CertStatus:
        request = (
            ocsp.OCSPRequestBuilder()
            .add_certificate(cert, issuer, hashes.SHA1())
            .build()
        )
        body = self._fetch(
            "POST",
            url,
            MAX_OCSP_BYTES,
            content=request.public_bytes(serialization.Encoding.DER),
            headers={"Content-Type": _OCSP_REQUEST},
        )
        try:
            response = ocsp.load_der_ocsp_response(body)
        except ValueError as error:
            raise _Unchecked("no es OCSP") from error
        if response.response_status != ocsp.OCSPResponseStatus.SUCCESSFUL:
            raise _Unchecked("OCSP sin éxito")
        signer = _signer_of(response, issuer)
        _verify_signature(
            signer.public_key(),
            response.signature,
            response.tbs_response_bytes,
            response.signature_hash_algorithm,
        )
        for single in response.responses:
            if single.serial_number != cert.serial_number:
                continue
            if single.issuer_name_hash != _hash(
                single.hash_algorithm, issuer.subject.public_bytes()
            ):
                continue
            if single.certificate_status == ocsp.OCSPCertStatus.GOOD:
                return CertStatus("good", base.not_after, base.issuer_name)
            if single.certificate_status == ocsp.OCSPCertStatus.REVOKED:
                reason = single.revocation_reason
                return CertStatus(
                    "revoked",
                    base.not_after,
                    base.issuer_name,
                    single.revocation_time_utc,
                    reason.value if reason is not None else None,
                )
            return base
        raise _Unchecked("la respuesta es de otro certificado")

    def _crl(
        self,
        url: str,
        cert: x509.Certificate,
        issuer: x509.Certificate,
        base: CertStatus,
    ) -> CertStatus:
        body = self._fetch("GET", url, MAX_CRL_BYTES)
        try:
            crl = (
                x509.load_pem_x509_crl(body)
                if body.lstrip().startswith(b"-----")
                else x509.load_der_x509_crl(body)
            )
        except ValueError as error:
            raise _Unchecked("no es una CRL") from error
        if crl.issuer != issuer.subject or not crl.is_signature_valid(
            issuer.public_key()
        ):
            raise _Unchecked("CRL de otro emisor")
        next_update = crl.next_update_utc
        if next_update is not None and next_update < datetime.now(UTC):
            raise _Unchecked("CRL caducada")
        revoked = crl.get_revoked_certificate_by_serial_number(cert.serial_number)
        if revoked is None:
            return CertStatus("good", base.not_after, base.issuer_name)
        try:
            reason = revoked.extensions.get_extension_for_class(
                x509.CRLReason
            ).value.reason.value
        except x509.ExtensionNotFound:
            reason = None
        return CertStatus(
            "revoked",
            base.not_after,
            base.issuer_name,
            revoked.revocation_date_utc,
            reason,
        )


def _hash(algorithm: hashes.HashAlgorithm, data: bytes) -> bytes:
    digest = hashes.Hash(algorithm)
    digest.update(data)
    return digest.finalize()
