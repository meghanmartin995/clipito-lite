"""Revocación por HTTP: OCSP del emisor (RFC 6960) o, si el certificado no trae OCSP, su CRL.

Solo se piden las URL http(s) que trae el propio certificado (AIA y CRL DP), a los puertos 80 y
443, sin redirecciones y nunca a una dirección privada. El nombre se resuelve una vez y la conexión
va a esa IP ya comprobada (con el `Host` y el SNI del nombre), así que un DNS que cambia entre la
comprobación y la conexión no lleva a otra dirección. Toda la comprobación tiene un plazo total
de 6 s, y como mucho van 4 a la vez; si están ocupadas, `unknown` al momento. Los resultados
`good` y `revoked` se guardan 10 minutos por clave del emisor y número de serie.

Cualquier fallo de red o una respuesta que no se puede comprobar es `unknown`: quien firma decide
qué hacer con eso.
"""

from __future__ import annotations

import ipaddress
import socket
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlparse

import httpcore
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
DEADLINE_SECONDS = 6.0
MAX_CONCURRENT_CHECKS = 4
CACHE_SECONDS = 600.0
CACHE_ENTRIES = 1024
ALLOWED_PORTS = (80, 443)
MAX_OCSP_BYTES = 64 * 1024
MAX_CRL_BYTES = 2 * 1024 * 1024
MAX_ISSUER_BYTES = 16 * 1024
_OCSP_REQUEST = "application/ocsp-request"

Resolver = Callable[[str], Iterable[str]]


class _Unchecked(Exception):
    """No se pudo saber el estado: red, URL no permitida o respuesta que no se puede comprobar."""


def _resolve(host: str) -> list[str]:
    return [str(info[4][0]) for info in socket.getaddrinfo(host, None)]


class _Deadline:
    """El plazo total de una comprobación: cada espera de red se recorta a lo que queda."""

    def __init__(self, seconds: float) -> None:
        self._end = time.monotonic() + seconds

    def remaining(self) -> float:
        left = self._end - time.monotonic()
        if left <= 0:
            raise _Unchecked("plazo agotado")
        return left

    def clamp(self, timeout: float | None) -> float:
        left = self.remaining()
        return left if timeout is None else min(timeout, left)


class _DeadlineStream(httpcore.NetworkStream):
    """Un socket cuyas lecturas y escrituras nunca esperan más allá del plazo total."""

    def __init__(self, stream: httpcore.NetworkStream, deadline: _Deadline) -> None:
        self._stream = stream
        self._deadline = deadline

    def _timeout(self, timeout: float | None, error: type[Exception]) -> float:
        try:
            return self._deadline.clamp(timeout)
        except _Unchecked as exc:
            raise error("plazo agotado") from exc

    def read(self, max_bytes: int, timeout: float | None = None) -> bytes:
        return self._stream.read(
            max_bytes, self._timeout(timeout, httpcore.ReadTimeout)
        )

    def write(self, buffer: bytes, timeout: float | None = None) -> None:
        self._stream.write(buffer, self._timeout(timeout, httpcore.WriteTimeout))

    def close(self) -> None:
        self._stream.close()

    def start_tls(
        self,
        ssl_context: object,
        server_hostname: str | None = None,
        timeout: float | None = None,
    ) -> httpcore.NetworkStream:
        stream = self._stream.start_tls(
            ssl_context,  # type: ignore[arg-type]
            server_hostname,
            self._timeout(timeout, httpcore.ConnectTimeout),
        )
        return _DeadlineStream(stream, self._deadline)

    def get_extra_info(self, info: str) -> object:
        return self._stream.get_extra_info(info)


class _PinnedBackend(httpcore.NetworkBackend):
    """Conecta siempre a la IP ya comprobada, sea cual sea el nombre que pida httpcore.

    La URL no cambia, así que el `Host`, el SNI y la comprobación del certificado TLS siguen
    siendo los del nombre original.
    """

    def __init__(
        self, network: httpcore.NetworkBackend, address: str, deadline: _Deadline
    ) -> None:
        self._network = network
        self._address = address
        self._deadline = deadline

    def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,
        local_address: str | None = None,
        socket_options: Iterable[object] | None = None,
    ) -> httpcore.NetworkStream:
        try:
            timeout = self._deadline.clamp(timeout)
        except _Unchecked as exc:
            raise httpcore.ConnectTimeout("plazo agotado") from exc
        stream = self._network.connect_tcp(
            self._address,
            port,
            timeout,
            local_address,
            socket_options,  # type: ignore[arg-type]
        )
        return _DeadlineStream(stream, self._deadline)

    def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,
        socket_options: Iterable[object] | None = None,
    ) -> httpcore.NetworkStream:
        raise httpcore.ConnectError("solo TCP")

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)


class _PinnedTransport(httpx.HTTPTransport):
    """El transporte de httpx sobre `_PinnedBackend`, sin proxies del entorno ni reintentos."""

    def __init__(self, backend: httpcore.NetworkBackend) -> None:
        super().__init__(trust_env=False)
        self._pool = httpcore.ConnectionPool(
            ssl_context=httpx.create_ssl_context(trust_env=False),
            max_connections=1,
            max_keepalive_connections=0,
            network_backend=backend,
        )


@dataclass(frozen=True)
class _Answer:
    status: str
    revoked_at: datetime | None
    reason: str | None


class _ResultCache:
    """`good` y `revoked` por (huella de la clave del emisor, número de serie), unos minutos.

    La clave es la del emisor y no su nombre: la respuesta solo vale si la firma esa clave, así
    que un certificado falso con el mismo nombre de emisor no puede escribir en la caché.
    """

    def __init__(self, seconds: float, entries: int) -> None:
        self._seconds = seconds
        self._entries = entries
        self._lock = threading.Lock()
        self._items: OrderedDict[tuple[bytes, int], tuple[float, _Answer]] = (
            OrderedDict()
        )

    def get(self, key: tuple[bytes, int]) -> _Answer | None:
        with self._lock:
            found = self._items.get(key)
            if found is None:
                return None
            if found[0] <= time.monotonic():
                del self._items[key]
                return None
            return found[1]

    def put(self, key: tuple[bytes, int], answer: _Answer) -> None:
        with self._lock:
            self._items.pop(key, None)
            self._items[key] = (time.monotonic() + self._seconds, answer)
            while len(self._items) > self._entries:
                self._items.popitem(last=False)


def _cache_key(cert: x509.Certificate, issuer: x509.Certificate) -> tuple[bytes, int]:
    spki = issuer.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    return _hash(hashes.SHA256(), spki), cert.serial_number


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
        *,
        network: httpcore.NetworkBackend | None = None,
        deadline: float = DEADLINE_SECONDS,
        max_concurrent: int = MAX_CONCURRENT_CHECKS,
        cache_seconds: float = CACHE_SECONDS,
    ) -> None:
        """`transport` sustituye toda la red (solo en tests); `network`, solo los sockets."""
        self._timeout = timeout
        self._transport = transport
        self._resolver = resolver
        self._network = network if network is not None else httpcore.SyncBackend()
        self._deadline_seconds = deadline
        self._slots = threading.BoundedSemaphore(max_concurrent)
        self._cache = _ResultCache(cache_seconds, CACHE_ENTRIES)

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
        if issuer_cert is not None:
            cached = self._cache.get(_cache_key(cert, issuer_cert))
            if cached is not None:
                return _with(base, cached)
        # Sin hueco libre, `unknown` al momento: nunca se espera a otra comprobación.
        if not self._slots.acquire(blocking=False):
            return base
        try:
            return self._check(
                cert, issuer_cert, base, _Deadline(self._deadline_seconds)
            )
        finally:
            self._slots.release()

    def _check(
        self,
        cert: x509.Certificate,
        issuer_cert: x509.Certificate | None,
        base: CertStatus,
        deadline: _Deadline,
    ) -> CertStatus:
        try:
            if issuer_cert is None:
                issuer_cert = self._download_issuer(cert, deadline)
                cached = self._cache.get(_cache_key(cert, issuer_cert))
                if cached is not None:
                    return _with(base, cached)
            ocsp_urls = _aia_urls(cert, AuthorityInformationAccessOID.OCSP)
            crl_urls = _crl_urls(cert)
            if ocsp_urls:
                answer = self._ocsp(ocsp_urls[0], cert, issuer_cert, deadline)
            elif crl_urls:
                answer = self._crl(crl_urls[0], cert, issuer_cert, deadline)
            else:
                return base
        except _Unchecked:
            return base
        if answer.status != "unknown":
            self._cache.put(_cache_key(cert, issuer_cert), answer)
        return _with(base, answer)

    def _pinned_address(self, url: str) -> str:
        """Resuelve una vez y devuelve la IP a la que conectar, si todas son públicas."""
        parsed = urlparse(url)
        host = parsed.hostname or ""
        try:
            port = parsed.port
        except ValueError as error:
            raise _Unchecked("puerto no válido") from error
        if port is not None and port not in ALLOWED_PORTS:
            raise _Unchecked("puerto no permitido")
        try:
            addresses = [ipaddress.ip_address(a) for a in self._resolver(host)]
        except (OSError, ValueError, UnicodeError) as error:
            raise _Unchecked("host no resuelto") from error
        if not addresses or not all(a.is_global for a in addresses):
            raise _Unchecked("dirección no permitida")
        return str(addresses[0])

    def _fetch(
        self,
        method: str,
        url: str,
        limit: int,
        deadline: _Deadline,
        **kwargs: object,
    ) -> bytes:
        address = self._pinned_address(url)
        transport = self._transport or _PinnedTransport(
            _PinnedBackend(self._network, address, deadline)
        )
        try:
            with (
                httpx.Client(
                    transport=transport,
                    timeout=deadline.clamp(self._timeout),
                    follow_redirects=False,
                    trust_env=False,
                ) as client,
                client.stream(method, url, **kwargs) as response,  # type: ignore[arg-type]
            ):
                if response.status_code != 200:
                    raise _Unchecked(f"respondió {response.status_code}")
                body = bytearray()
                for chunk in response.iter_bytes():
                    body += chunk
                    if len(body) > limit:
                        raise _Unchecked("respuesta demasiado grande")
                    deadline.remaining()
                return bytes(body)
        except (httpx.HTTPError, httpcore.TimeoutException, OSError) as error:
            raise _Unchecked("sin respuesta") from error

    def _download_issuer(
        self, cert: x509.Certificate, deadline: _Deadline
    ) -> x509.Certificate:
        """El certificado del emisor desde la AIA (caIssuers), DER o PEM, firmante del de `cert`."""
        for url in _aia_urls(cert, AuthorityInformationAccessOID.CA_ISSUERS):
            body = self._fetch("GET", url, MAX_ISSUER_BYTES, deadline)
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
        deadline: _Deadline,
    ) -> _Answer:
        request = (
            ocsp.OCSPRequestBuilder()
            .add_certificate(cert, issuer, hashes.SHA1())
            .build()
        )
        body = self._fetch(
            "POST",
            url,
            MAX_OCSP_BYTES,
            deadline,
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
                return _Answer("good", None, None)
            if single.certificate_status == ocsp.OCSPCertStatus.REVOKED:
                reason = single.revocation_reason
                return _Answer(
                    "revoked",
                    single.revocation_time_utc,
                    reason.value if reason is not None else None,
                )
            return _Answer("unknown", None, None)
        raise _Unchecked("la respuesta es de otro certificado")

    def _crl(
        self,
        url: str,
        cert: x509.Certificate,
        issuer: x509.Certificate,
        deadline: _Deadline,
    ) -> _Answer:
        body = self._fetch("GET", url, MAX_CRL_BYTES, deadline)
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
            return _Answer("good", None, None)
        try:
            reason = revoked.extensions.get_extension_for_class(
                x509.CRLReason
            ).value.reason.value
        except x509.ExtensionNotFound:
            reason = None
        return _Answer("revoked", revoked.revocation_date_utc, reason)


def _with(base: CertStatus, answer: _Answer) -> CertStatus:
    if answer.status == "good":
        return CertStatus("good", base.not_after, base.issuer_name)
    if answer.status == "revoked":
        return CertStatus(
            "revoked",
            base.not_after,
            base.issuer_name,
            answer.revoked_at,
            answer.reason,
        )
    return base


def _hash(algorithm: hashes.HashAlgorithm, data: bytes) -> bytes:
    digest = hashes.Hash(algorithm)
    digest.update(data)
    return digest.finalize()
