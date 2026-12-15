"""Conversor a PDF con Gotenberg (ruta de LibreOffice)."""

from __future__ import annotations

import httpx

from api.convert.application import ConverterUnavailable
from api.convert.domain import conversion_failed

TIMEOUT_SECONDS = 90.0
_ROUTE = "/forms/libreoffice/convert"
_PDF_MAGIC = b"%PDF-"


class GotenbergConverter:
    def __init__(
        self,
        base_url: str,
        username: str | None = None,
        password: str | None = None,
        timeout: float = TIMEOUT_SECONDS,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._url = base_url.rstrip("/") + _ROUTE
        self._auth = (
            httpx.BasicAuth(username, password) if username and password else None
        )
        self._timeout = timeout
        self._transport = transport

    def convert(self, content: bytes, extension: str) -> bytes:
        # El nombre original no sale de la API: Gotenberg recibe un nombre fijo.
        files = {"files": (f"document.{extension}", content)}
        try:
            with httpx.Client(
                transport=self._transport, timeout=self._timeout, auth=self._auth
            ) as client:
                response = client.post(self._url, files=files)
        except httpx.HTTPError as error:
            raise ConverterUnavailable("Gotenberg no responde") from error
        status = response.status_code
        if status in (401, 403) or status >= 500:
            raise ConverterUnavailable(f"Gotenberg respondió {status}")
        if 400 <= status < 500:
            raise conversion_failed()
        if not response.content.startswith(_PDF_MAGIC):
            raise ConverterUnavailable("Gotenberg no devolvió un PDF")
        return response.content
