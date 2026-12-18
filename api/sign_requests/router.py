"""Entrada HTTP de los envíos a firmar: `/api/sign-requests`."""

from __future__ import annotations

import base64
import binascii
import logging
from collections.abc import Callable, Coroutine
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, StringConstraints

from api.sign_requests.application import (
    SendCommand,
    ShareCommand,
    SignNotConfigured,
    SignRequestError,
    SignStoreUnavailable,
    Visit,
)
from api.sign_requests.code_router import code_router, require_code
from api.sign_requests.domain import (
    MAX_BLANKS,
    MAX_DOCUMENT_BYTES,
    MAX_SIGNATURE_BYTES,
    MAX_SIGNED_BYTES,
    bad_document,
    too_large,
)
from api.sign_requests.wiring import UseCases, get_use_cases

logger = logging.getLogger(__name__)

# Margen del JSON para lo que no es el archivo (nombres, sitio y huecos), como el de
# `/api/convert`. Con él, un archivo justo por encima de su tope sigue respondiendo
# 422 `too_large`, y un cuerpo mayor recibe 413 antes de leerlo entero.
JSON_MARGIN_BYTES = 64 * 1024


def _base64_length(limit: int) -> int:
    """Caracteres base64 que admite `_decode` para un archivo de `limit` bytes."""
    return (limit // 3 + 1) * 4


SEND_BODY_BYTES = _base64_length(MAX_DOCUMENT_BYTES) + JSON_MARGIN_BYTES
SIGN_BODY_BYTES = _base64_length(MAX_SIGNED_BYTES) + JSON_MARGIN_BYTES
SIGNATURE_BODY_BYTES = _base64_length(MAX_SIGNATURE_BYTES) + JSON_MARGIN_BYTES
DECLINE_BODY_BYTES = 16 * 1024


class _NotConfiguredAware(APIRoute):
    """Traduce `SignNotConfigured` a 503 `not_configured` en todas las rutas del módulo."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def guarded(request: Request) -> Response:
            try:
                return await handler(request)
            except SignNotConfigured as error:
                return JSONResponse(
                    status_code=503,
                    content={"detail": str(error), "error": "not_configured"},
                )

        return guarded


router = APIRouter(prefix="/api/sign-requests", route_class=_NotConfiguredAware)

_STATUS_BY_KIND = {
    "VALIDATION": 422,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "RATE_LIMITED": 429,
}
_STORE_ERROR_DETAIL = "No se pudo atender la petición"

Token = Annotated[str, Header(alias="X-Sign-Token", max_length=200)]
ClientId = Annotated[str, Header(alias="X-Client-Id", min_length=1, max_length=100)]
Cases = Annotated[UseCases, Depends(get_use_cases)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
# Ver, firmar y rechazar esperan al código para firmar, si el envío lo pide (code_router.py).
CodeOpen = [Depends(require_code)]


class SpotIn(BaseModel):
    page: int = Field(ge=1)
    x: float
    y: float


class BlankIn(BaseModel):
    page: int = Field(ge=1)
    kind: str = Field(max_length=40)
    key: str | None = Field(default=None, max_length=100)
    name: str | None = Field(default=None, max_length=200)
    x: float
    y: float
    w: float
    size: float


class SendBody(BaseModel):
    document: str
    document_name: str = Field(min_length=1, max_length=200)
    signer_name: Name
    sender_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    spot: SpotIn | None = None
    blanks: list[BlankIn] = Field(default_factory=list, max_length=MAX_BLANKS)


class ShareBody(BaseModel):
    document: str
    document_name: str = Field(min_length=1, max_length=200)
    sender_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""


class SignBody(BaseModel):
    document: str
    # Quien firma marca «Acepto firmar este documento de forma electrónica»; sin ello, 422.
    consent: bool = False


class SignatureBody(BaseModel):
    png: str


class DeclineBody(BaseModel):
    reason: str = Field(default="", max_length=500)


def _decode(text: str, limit: int) -> bytes:
    """Decodifica base64 tras comprobar la longitud, para no inflar la memoria con lo enorme."""
    if len(text) > _base64_length(limit):
        raise too_large()
    try:
        return base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as error:
        raise bad_document() from error


def _error_response(error: SignRequestError) -> JSONResponse:
    return JSONResponse(
        status_code=_STATUS_BY_KIND.get(error.kind, 400),
        content={"detail": error.message, "error": error.code.lower()},
    )


def _unavailable(error: SignStoreUnavailable) -> HTTPException:
    # Solo el tipo de la causa: el detalle podría repetir datos del almacén.
    cause = type(error.__cause__).__name__ if error.__cause__ else "sin causa"
    logger.warning("Almacén de envíos no disponible (%s)", cause)
    return HTTPException(502, detail=_STORE_ERROR_DETAIL)


def _iso(value) -> str | None:
    return value.isoformat() if value else None


def _stamp_body(stamp) -> dict[str, str] | None:
    if stamp is None:
        return None
    return {
        "token": base64.b64encode(stamp.token).decode("ascii"),
        "time": _iso(stamp.time),
        "authority": stamp.authority,
    }


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _visit(request: Request) -> Visit:
    """La IP (la que deja `api.proxy` tras el proxy de Render) y el navegador de quien firma."""
    return Visit(_client_ip(request), request.headers.get("user-agent", ""))


def _events_body(events) -> list[dict[str, str]]:
    return [
        {"type": e.type, "at": _iso(e.at), "ip": e.ip, "user_agent": e.user_agent}
        for e in events
    ]


def _pdf(content: bytes) -> Response:
    return Response(
        content, media_type="application/pdf", headers={"Cache-Control": "no-store"}
    )


@router.post("", status_code=201, max_body_size=SEND_BODY_BYTES)
def send_for_signature(
    body: SendBody, request: Request, x_client_id: ClientId, cases: Cases
) -> Any:
    try:
        command = SendCommand(
            client_id=x_client_id,
            ip=_client_ip(request),
            document=_decode(body.document, MAX_DOCUMENT_BYTES),
            document_name=body.document_name,
            signer_name=body.signer_name,
            sender_name=body.sender_name,
            spot=body.spot.model_dump() if body.spot else None,
            blanks=tuple(blank.model_dump(exclude_none=True) for blank in body.blanks),
        )
        created = cases.send.send(command)
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {
        "signer_token": created.signer_token,
        "sender_token": created.sender_token,
        "expires_at": _iso(created.expires_at),
    }


@router.post("/share", status_code=201, max_body_size=SEND_BODY_BYTES)
def share_document(body: ShareBody, request: Request, x_client_id: ClientId, cases: Cases) -> Any:
    """Un enlace para ver y descargar el documento, sin firma, que caduca a los 7 días."""
    try:
        command = ShareCommand(
            client_id=x_client_id,
            ip=_client_ip(request),
            document=_decode(body.document, MAX_DOCUMENT_BYTES),
            document_name=body.document_name,
            sender_name=body.sender_name,
        )
        created = cases.share.share(command)
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {"token": created.signer_token, "expires_at": _iso(created.expires_at)}


@router.get("/shared")
def find_shared(cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        view = cases.find_shared.find(x_sign_token)
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {
        "document_name": view.document_name,
        "sender_name": view.sender_name,
        "expires_at": _iso(view.expires_at),
    }


@router.get("/shared/document")
def find_shared_document(cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        return _pdf(cases.find_shared.find_document(x_sign_token))
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error


@router.post("/phone", status_code=201)
def request_phone_signature(request: Request, x_client_id: ClientId, cases: Cases) -> Any:
    try:
        created = cases.request_phone.request(x_client_id, _client_ip(request))
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {
        "signer_token": created.signer_token,
        "sender_token": created.sender_token,
        "expires_at": _iso(created.expires_at),
    }


@router.get("/signer")
def find_for_signer(request: Request, cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        view = cases.find_for_signer.find(x_sign_token, _visit(request))
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {
        "kind": view.kind,
        "status": view.status,
        "document_name": view.document_name,
        "signer_name": view.signer_name,
        "sender_name": view.sender_name,
        "spot": view.spot,
        "blanks": view.blanks,
        "expires_at": _iso(view.expires_at),
    }


@router.get("/signer/document", dependencies=CodeOpen)
def find_original_document(cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        return _pdf(cases.find_for_signer.find_document(x_sign_token))
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error


@router.post("/signer/sign", max_body_size=SIGN_BODY_BYTES, dependencies=CodeOpen)
def sign_document(
    body: SignBody, request: Request, cases: Cases, x_sign_token: Token = ""
) -> Any:
    try:
        signed = cases.sign.sign(
            x_sign_token,
            _decode(body.document, MAX_SIGNED_BYTES),
            consent=body.consent,
            visit=_visit(request),
        )
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {
        "signed_at": _iso(signed.signed_at),
        "document_sha256": signed.document_sha256,
        "signed_sha256": signed.signed_sha256,
        "timestamp": _stamp_body(signed.stamp),
    }


@router.post("/signer/signature", max_body_size=SIGNATURE_BODY_BYTES)
def give_phone_signature(body: SignatureBody, cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        signed_at = cases.give_phone.give(x_sign_token, _decode(body.png, MAX_SIGNATURE_BYTES))
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {"signed_at": _iso(signed_at)}


@router.post("/signer/decline", max_body_size=DECLINE_BODY_BYTES, dependencies=CodeOpen)
def decline_to_sign(
    body: DeclineBody, request: Request, cases: Cases, x_sign_token: Token = ""
) -> Any:
    try:
        declined_at = cases.decline.decline(x_sign_token, body.reason.strip(), _visit(request))
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {"declined_at": _iso(declined_at)}


@router.get("/sender")
def find_for_sender(cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        view = cases.find_for_sender.find(x_sign_token)
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    record = view.record
    return {
        "kind": view.kind,
        "status": view.status,
        "signer_name": view.signer_name,
        "sent_at": _iso(view.sent_at),
        "answered_at": _iso(view.answered_at),
        "reason": view.reason,
        "record": {
            "signer_name": record.signer_name,
            "signed_at": _iso(record.signed_at),
            "document_sha256": record.document_sha256,
            "signed_sha256": record.signed_sha256,
            "timestamp": _stamp_body(record.stamp),
            "events": _events_body(record.events),
        }
        if record
        else None,
        "expires_at": _iso(view.expires_at),
    }


@router.get("/sender/document")
def find_signed_document(cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        return _pdf(cases.find_for_sender.find_signed_document(x_sign_token))
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error


@router.post("/sender/signature")
def collect_phone_signature(cases: Cases, x_sign_token: Token = "") -> Any:
    try:
        png = cases.collect_phone.collect(x_sign_token)
    except SignRequestError as error:
        return _error_response(error)
    except SignStoreUnavailable as error:
        raise _unavailable(error) from error
    return {"png": base64.b64encode(png).decode("ascii")}


# El código para firmar: sus rutas van bajo el mismo prefijo.
router.include_router(code_router)
