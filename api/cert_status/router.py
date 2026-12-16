"""Entrada HTTP del estado de revocación: `POST /api/cert-status`.

Recibe solo certificados públicos (el del firmante y el de su emisor), nunca la clave privada.
"""

from __future__ import annotations

import json
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from api.cert_status.application import (
    CertStatus,
    CertStatusCommand,
    CertStatusError,
    CheckCertStatus,
)
from api.cert_status.domain import invalid_certificate
from api.cert_status.wiring import get_check_cert_status

router = APIRouter()

MAX_BODY_BYTES = 16 * 1024 + 512
_STATUS_BY_KIND = {"VALIDATION": 422, "RATE_LIMITED": 429}


async def _read_body(request: Request) -> dict:
    """Lee el JSON con un tope de unos 16 KB de cuerpo."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_BODY_BYTES:
        raise invalid_certificate()
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise invalid_certificate()
    try:
        data = json.loads(bytes(body))
    except ValueError as error:
        raise invalid_certificate() from error
    return data if isinstance(data, dict) else {}


def _iso(moment: datetime) -> str:
    return moment.isoformat().replace("+00:00", "Z")


def _content(result: CertStatus) -> dict:
    content: dict = {"status": result.status, "notAfter": _iso(result.not_after)}
    if result.revoked_at is not None:
        content["revokedAt"] = _iso(result.revoked_at)
    if result.reason is not None:
        content["reason"] = result.reason
    return content


@router.post("/api/cert-status")
async def cert_status(
    request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    use_case: Annotated[CheckCertStatus, Depends(get_check_cert_status)],
) -> Response:
    ip = request.client.host if request.client else "unknown"
    try:
        data = await _read_body(request)
        command = CertStatusCommand.create(
            data.get("leaf"), data.get("issuer"), x_client_id, ip
        )
        result = await run_in_threadpool(use_case.check, command)
    except CertStatusError as error:
        return JSONResponse(
            status_code=_STATUS_BY_KIND.get(error.kind, 400),
            content={"detail": error.message, "error": error.code.lower()},
        )
    return JSONResponse(_content(result), headers={"Cache-Control": "no-store"})
