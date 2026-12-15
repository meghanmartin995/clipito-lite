"""Autoridad de sellado RFC 3161: pide un `TimeStampToken` por HTTP."""

from __future__ import annotations

import secrets

import httpx
from asn1crypto import algos, cms, core, tsp

from api.timestamp.application import TimestampUnavailable

TIMEOUT_SECONDS = 10.0
_QUERY_TYPE = "application/timestamp-query"
_NONCE_BITS = 64
_ACCEPTED = frozenset({"granted", "granted_with_mods"})


class Rfc3161Authority:
    def __init__(
        self,
        url: str,
        timeout: float = TIMEOUT_SECONDS,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._url = url
        self._timeout = timeout
        self._transport = transport

    def timestamp(self, digest: bytes) -> bytes:
        nonce = secrets.randbits(_NONCE_BITS)
        request = tsp.TimeStampReq(
            {
                "version": 1,
                "message_imprint": {
                    "hash_algorithm": algos.DigestAlgorithm({"algorithm": "sha256"}),
                    "hashed_message": digest,
                },
                "nonce": nonce,
                "cert_req": True,
            }
        )
        try:
            with httpx.Client(
                transport=self._transport, timeout=self._timeout
            ) as client:
                response = client.post(
                    self._url,
                    content=request.dump(),
                    headers={"Content-Type": _QUERY_TYPE},
                )
        except httpx.HTTPError as error:
            raise TimestampUnavailable("La autoridad no responde") from error
        if response.status_code != 200:
            raise TimestampUnavailable(f"La autoridad respondió {response.status_code}")
        return _accepted_token(response.content, digest, nonce)


def _accepted_token(body: bytes, digest: bytes, nonce: int) -> bytes:
    """Devuelve el token DER si la respuesta cumple lo pedido; si no, lanza el fallo."""
    try:
        parsed = tsp.TimeStampResp.load(body)
        status = parsed["status"]["status"].native
        if status not in _ACCEPTED:
            raise TimestampUnavailable(f"La autoridad respondió con estado {status}")
        token = parsed["time_stamp_token"]
        if not isinstance(token, cms.ContentInfo) or token["content_type"].native != (
            "signed_data"
        ):
            raise TimestampUnavailable("La respuesta no trae un sello")
        encapsulated = token["content"]["encap_content_info"]["content"]
        if not isinstance(encapsulated, core.ParsableOctetString):
            raise TimestampUnavailable("El sello no trae su contenido")
        info = tsp.TSTInfo.load(encapsulated.contents)
        imprint = info["message_imprint"]
        if (
            imprint["hash_algorithm"]["algorithm"].native != "sha256"
            or imprint["hashed_message"].native != digest
        ):
            raise TimestampUnavailable("El sello es de otra huella")
        if info["nonce"].native != nonce:
            raise TimestampUnavailable("El sello es de otra petición")
        return token.dump()
    except TimestampUnavailable:
        raise
    except (ValueError, TypeError, KeyError) as error:
        raise TimestampUnavailable("La respuesta no es RFC 3161") from error
