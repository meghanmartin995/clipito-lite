"""Entrada HTTP de `POST /api/details/read`: los datos de una persona en una foto, una captura o
las páginas de un PDF escaneado que adjunta en el chat de Rellenar.

Cuenta como una petición de IA. Un cuerpo de más de 2 MB es 413 antes de leerlo. Sin modelo
(sin clave), 503: la web pide que escriba los datos.
"""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from api.ask.application import AskError, ModelUnavailable
from api.ask.details_application import ReadDetails
from api.ask.details_domain import (
    MAX_DETAIL_IMAGE_BYTES,
    MAX_DETAIL_IMAGES,
    MAX_DETAILS_BODY_BYTES,
    ReadCommand,
)
from api.ask.fields_domain import FieldImage
from api.ask.fields_router import _error, _ip, _model_error, _own_key
from api.ask.wiring import get_read_details, own_key_read_details

router = APIRouter()

# base64 ocupa 4/3 de los bytes.
_MAX_DATA_CHARS = (MAX_DETAIL_IMAGE_BYTES * 4) // 3 + 4


class ImageIn(BaseModel):
    media_type: Literal["image/jpeg", "image/png"] = "image/jpeg"
    data: str = Field(min_length=4, max_length=_MAX_DATA_CHARS)


class ReadBody(BaseModel):
    images: list[ImageIn] = Field(min_length=1, max_length=MAX_DETAIL_IMAGES)


class DetailsOut(BaseModel):
    name: str | None = None
    dni: str | None = None
    address: str | None = None
    email: str | None = None
    phone: str | None = None
    iban: str | None = None


class ReadResponse(BaseModel):
    details: DetailsOut
    text: str = ""
    model: str | None = None
    trace_id: str | None = None


@router.post(
    "/api/details/read",
    response_model=ReadResponse,
    response_model_exclude_none=True,
    max_body_size=MAX_DETAILS_BODY_BYTES,
)
def read_details(
    body: ReadBody,
    http_request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    use_case: Annotated[ReadDetails, Depends(get_read_details)],
    x_api_key: Annotated[str | None, Header(alias="X-Api-Key")] = None,
) -> ReadResponse | JSONResponse:
    own_key = _own_key(x_api_key)
    try:
        command = ReadCommand.create(
            x_client_id,
            _ip(http_request),
            # Las imágenes van como páginas 1..3 solo para reutilizar el tipo.
            [FieldImage(i + 1, image.media_type, image.data) for i, image in enumerate(body.images)],
        )
        if own_key:
            with own_key_read_details(own_key) as own_read:
                answer = own_read.answer(command)
        else:
            answer = use_case.answer(command)
    except AskError as error:
        return _error(error)
    except ModelUnavailable as error:
        raise _model_error(error, own_key) from error
    return ReadResponse(
        details=DetailsOut(**answer.details),
        text=answer.text,
        model=answer.model,
        trace_id=answer.trace_id,
    )
