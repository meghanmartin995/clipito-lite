"""Entrada HTTP de la conversión: `POST /api/convert`."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from python_multipart import MultipartParser
from python_multipart.exceptions import MultipartParseError
from python_multipart.multipart import parse_options_header

from api.convert.application import (
    ConvertCommand,
    ConvertDocument,
    ConvertError,
    ConverterUnavailable,
)
from api.convert.domain import MAX_FILE_BYTES, empty_file, file_too_large
from api.convert.wiring import get_convert_document

router = APIRouter()

MULTIPART_MARGIN_BYTES = 64 * 1024
_MAX_BODY_BYTES = MAX_FILE_BYTES + MULTIPART_MARGIN_BYTES
_STATUS_BY_KIND = {
    "VALIDATION": 422,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "RATE_LIMITED": 429,
}
_UNAVAILABLE_DETAIL = "El conversor no responde"


class _FilePart:
    """Recoge en memoria el campo `file` del multipart; ignora los demás."""

    def __init__(self) -> None:
        self.filename = ""
        self.content = bytearray()
        self.found = False
        self._header_name = bytearray()
        self._header_value = bytearray()
        self._headers: dict[bytes, bytes] = {}
        self._wanted = False

    def on_part_begin(self) -> None:
        self._headers = {}
        self._wanted = False

    def on_header_begin(self) -> None:
        self._header_name.clear()
        self._header_value.clear()

    def on_header_field(self, data: bytes, start: int, end: int) -> None:
        self._header_name += data[start:end]

    def on_header_value(self, data: bytes, start: int, end: int) -> None:
        self._header_value += data[start:end]

    def on_header_end(self) -> None:
        self._headers[bytes(self._header_name).lower()] = bytes(self._header_value)

    def on_headers_finished(self) -> None:
        _, options = parse_options_header(self._headers.get(b"content-disposition"))
        if self.found or options.get(b"name") != b"file":
            return
        self._wanted = True
        self.found = True
        self.filename = options.get(b"filename", b"").decode("utf-8", "replace")

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        if self._wanted:
            self.content += data[start:end]

    def on_part_end(self) -> None:
        self._wanted = False


async def _read_file(request: Request) -> tuple[str, bytes]:
    """Lee el campo `file` del cuerpo, todo en memoria, sin `UploadFile` ni `request.form()`."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > _MAX_BODY_BYTES:
        raise file_too_large()
    _, params = parse_options_header(request.headers.get("content-type"))
    boundary = params.get(b"boundary")
    if not boundary:
        raise empty_file()
    part = _FilePart()
    parser = MultipartParser(
        boundary,
        {
            "on_part_begin": part.on_part_begin,
            "on_header_begin": part.on_header_begin,
            "on_header_field": part.on_header_field,
            "on_header_value": part.on_header_value,
            "on_header_end": part.on_header_end,
            "on_headers_finished": part.on_headers_finished,
            "on_part_data": part.on_part_data,
            "on_part_end": part.on_part_end,
        },
    )
    received = 0
    try:
        async for chunk in request.stream():
            received += len(chunk)
            if received > _MAX_BODY_BYTES:
                raise file_too_large()
            parser.write(chunk)
        parser.finalize()
    except MultipartParseError as error:
        raise empty_file() from error
    return part.filename, bytes(part.content)


def _error_response(error: ConvertError) -> JSONResponse:
    return JSONResponse(
        status_code=_STATUS_BY_KIND.get(error.kind, 400),
        content={"detail": error.message, "error": error.code.lower()},
    )


@router.post("/api/convert")
async def convert(
    request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    convert_document: Annotated[ConvertDocument, Depends(get_convert_document)],
) -> Response:
    ip = request.client.host if request.client else "unknown"
    try:
        filename, content = await _read_file(request)
        command = ConvertCommand.create(filename, content, x_client_id, ip)
        pdf = await run_in_threadpool(convert_document.convert, command)
    except ConvertError as error:
        return _error_response(error)
    except ConverterUnavailable:
        return JSONResponse(
            status_code=502,
            content={"detail": _UNAVAILABLE_DETAIL, "error": "converter_unavailable"},
        )
    return Response(
        pdf, media_type="application/pdf", headers={"Cache-Control": "no-store"}
    )
