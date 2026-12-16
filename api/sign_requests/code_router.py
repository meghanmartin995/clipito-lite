"""Entrada HTTP del código para firmar, bajo `/api/sign-requests` (`router.py` la incluye).

- `GET  /code/channels`       los canales con claves: `{"channels": ["sms", "email"]}` (vacía sin claves).
- `POST /sender/code`         quien envía (X-Sign-Token de quien envía): `{channel, to}` -> `{channel, to}` enmascarado.
- `GET  /sender/code`         quien envía: el canal, el destino enmascarado y los eventos para el registro.
- `GET  /signer/code`         quien firma: si hace falta código y en qué punto está.
- `POST /signer/code`         quien firma: manda un código nuevo (al abrir el enlace o con Reenviar).
- `POST /signer/code/verify`  quien firma: `{code}`; uno bueno abre el documento.

`require_code` es la dependencia que cierra ver, firmar y rechazar mientras falte el código (403).
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Coroutine
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field

from api.sign_requests.application import (
    SignNotConfigured,
    SignRequestError,
    SignStoreUnavailable,
)
from api.sign_requests.code_application import CodeStatus
from api.sign_requests.code_wiring import CodeCases, get_code_cases

logger = logging.getLogger(__name__)



class _NotConfiguredAware(APIRoute):
    """Como en `router.py`: `SignNotConfigured` es 503 `not_configured`."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def guarded(request: Request) -> Response:
            try:
                return await handler(request)
            except SignNotConfigured as error:
                return JSONResponse(status_code=503, content={"detail": str(error), "error": "not_configured"})

        return guarded


code_router = APIRouter(route_class=_NotConfiguredAware)

_STATUS_BY_KIND = {
    "VALIDATION": 422,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "RATE_LIMITED": 429,
    "FORBIDDEN": 403,
    "UNAVAILABLE": 502,
}
CODE_BODY_BYTES = 4 * 1024

Token = Annotated[str, Header(alias="X-Sign-Token", max_length=200)]
Codes = Annotated[CodeCases, Depends(get_code_cases)]


class RequireBody(BaseModel):
    channel: str = Field(max_length=10)
    to: str = Field(min_length=3, max_length=254)


class SendBody(BaseModel):
    lang: str = Field(default="es", max_length=10)


class VerifyBody(BaseModel):
    code: str = Field(max_length=20)


def error_body(error: SignRequestError) -> JSONResponse:
    extra = getattr(error, "extra", None) or {}
    return JSONResponse(
        status_code=_STATUS_BY_KIND.get(error.kind, 400),
        content={"detail": error.message, "error": error.code.lower(), **extra},
    )


def _unavailable(error: SignStoreUnavailable) -> HTTPException:
    cause = type(error.__cause__).__name__ if error.__cause__ else "sin causa"
    logger.warning("Almacén de códigos no disponible (%s)", cause)
    return HTTPException(502, detail="No se pudo atender la petición")


def _status(status: CodeStatus) -> dict[str, Any]:
    return {
        "needed": status.needed,
        "verified": status.verified,
        "channel": status.channel or None,
        "to": status.to or None,
        "sent": status.sent,
        "resend_in": status.resend_in,
        "left": status.left,
    }


def require_code(codes: Codes, x_sign_token: Token = "") -> None:
    """Dependencia de ver, firmar y rechazar: 403 mientras falte el código (la web lee el estado)."""
    try:
        codes.gate.require_open(x_sign_token)
    except SignRequestError as error:
        raise HTTPException(403, detail=error.message) from error
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error


@code_router.get("/code/channels")
def code_channels(codes: Codes) -> Any:
    return {"channels": codes.require.available()}


@code_router.post("/sender/code", status_code=201, max_body_size=CODE_BODY_BYTES)
def require(body: RequireBody, codes: Codes, x_sign_token: Token = "") -> Any:
    try:
        masked = codes.require.require(x_sign_token, body.channel, body.to)
    except SignRequestError as error:
        return error_body(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {"channel": body.channel, "to": masked}


@code_router.get("/sender/code")
def code_record(codes: Codes, x_sign_token: Token = "") -> Any:
    try:
        log = codes.record.find(x_sign_token)
    except SignRequestError as error:
        return error_body(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    if log is None:
        return {"channel": None, "to": None, "events": []}
    return {
        "channel": log.channel,
        "to": log.to,
        "events": [
            {"type": e.type, "at": e.at.isoformat(), "channel": e.channel, "to": e.to} for e in log.events
        ],
    }


@code_router.get("/signer/code")
def find_code(codes: Codes, x_sign_token: Token = "") -> Any:
    try:
        return _status(codes.find.find(x_sign_token))
    except SignRequestError as error:
        return error_body(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error


@code_router.post("/signer/code", max_body_size=CODE_BODY_BYTES)
def send_code(codes: Codes, body: SendBody | None = None, x_sign_token: Token = "") -> Any:
    try:
        return _status(codes.send.send(x_sign_token, (body or SendBody()).lang))
    except SignRequestError as error:
        return error_body(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error


@code_router.post("/signer/code/verify", max_body_size=CODE_BODY_BYTES)
def verify_code(body: VerifyBody, codes: Codes, x_sign_token: Token = "") -> Any:
    try:
        return _status(codes.verify.verify(x_sign_token, body.code.strip()))
    except SignRequestError as error:
        return error_body(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
