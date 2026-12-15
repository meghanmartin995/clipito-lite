"""Entrada HTTP del sello de tiempo: `POST /api/timestamp`."""

from __future__ import annotations

import base64
import json
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from api.timestamp.application import (
    TimestampCommand,
    TimestampError,
    TimestampHash,
    TimestampUnavailable,
)
from api.timestamp.domain import invalid_hash
from api.timestamp.wiring import get_timestamp_hash

router = APIRouter()

MAX_BODY_BYTES = 1024
_STATUS_BY_KIND = {
    "VALIDATION": 422,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "RATE_LIMITED": 429,
}
_UNAVAILABLE_DETAIL = "La autoridad de sellado no responde"


async def _read_hash(request: Request) -> object:
    """Lee el campo `hash` del JSON, con un tope de 1 KB de cuerpo."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_BODY_BYTES:
        raise invalid_hash()
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise invalid_hash()
    try:
        data = json.loads(bytes(body))
    except ValueError as error:
        raise invalid_hash() from error
    return data.get("hash") if isinstance(data, dict) else None


def _error_response(error: TimestampError) -> JSONResponse:
    return JSONResponse(
        status_code=_STATUS_BY_KIND.get(error.kind, 400),
        content={"detail": error.message, "error": error.code.lower()},
    )


@router.post("/api/timestamp")
async def timestamp(
    request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    timestamp_hash: Annotated[TimestampHash, Depends(get_timestamp_hash)],
) -> Response:
    ip = request.client.host if request.client else "unknown"
    try:
        command = TimestampCommand.create(await _read_hash(request), x_client_id, ip)
        token = await run_in_threadpool(timestamp_hash.timestamp, command)
    except TimestampError as error:
        return _error_response(error)
    except TimestampUnavailable:
        return JSONResponse(
            status_code=502,
            content={"detail": _UNAVAILABLE_DETAIL, "error": "timestamp_unavailable"},
        )
    return JSONResponse(
        {"token": base64.b64encode(token).decode("ascii")},
        headers={"Cache-Control": "no-store"},
    )
