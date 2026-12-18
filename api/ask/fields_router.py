"""Entrada HTTP del mapa de huecos y de las respuestas guiadas (#224).

`POST /api/fields/map`: de quién es cada hueco vacío y qué dato lleva.
`POST /api/fields/answer`: los valores que contesta una respuesta de la persona.
Cada una cuenta como una petición de IA. Sin modelo (sin clave), 503: la web usa las reglas.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from api.ask.application import AskError, ModelKeyRejected, ModelUnavailable
from api.ask.fields_application import AnswerFields, MapFields
from api.ask.fields_domain import (
    MAX_ANSWER_CHARS,
    MAX_FIELD_IMAGES,
    MAX_FIELD_PAGES,
    MAX_HEADING_CHARS,
    MAX_LABEL_CHARS,
    MAX_LINE_CHARS,
    MAX_LINES_PER_PAGE,
    MAX_QUESTION_CHARS,
    MAX_SPOTS,
    AnswerCommand,
    AnswerField,
    FieldImage,
    FieldLine,
    FieldPage,
    FieldSpot,
    MapCommand,
)
from api.ask.wiring import (
    fields_unavailable,
    get_answer_fields,
    get_map_fields,
    own_key_fields,
)

router = APIRouter()

# Con hasta 3 páginas en imagen de unos 100 KB cada una.
MAX_FIELDS_BODY_BYTES = 1536 * 1024
_STATUS_BY_KIND = {"VALIDATION": 422, "RATE_LIMITED": 429}
_MODEL_ERROR_DETAIL = "No se pudo leer el documento"
_KEY_REJECTED_DETAIL = "La clave de Anthropic no es válida"
_KEY_SHAPE_DETAIL = "La clave de Anthropic no tiene un formato válido"
_ID_PATTERN = r"^[A-Za-z0-9:_.-]+$"


def _own_key(raw: str | None) -> str:
    key = (raw or "").strip()
    if len(key) > 256 or any(not "!" <= char <= "~" for char in key):
        raise HTTPException(422, detail=_KEY_SHAPE_DETAIL)
    return key


class LineIn(BaseModel):
    y: float
    text: str = Field(max_length=MAX_LINE_CHARS)


class FieldPageIn(BaseModel):
    page: int = Field(ge=1)
    lines: list[LineIn] = Field(default_factory=list, max_length=MAX_LINES_PER_PAGE)


class SpotIn(BaseModel):
    id: str = Field(min_length=1, max_length=80, pattern=_ID_PATTERN)
    page: int = Field(ge=1)
    kind: Literal["cell", "box", "block", "gap", "field"]
    label: str = Field(default="", max_length=MAX_LABEL_CHARS)
    heading: str = Field(default="", max_length=MAX_HEADING_CHARS)
    x: float
    y: float
    w: float = Field(ge=0)
    h: float = Field(ge=0)


class ImageIn(BaseModel):
    page: int = Field(ge=1)
    media_type: Literal["image/jpeg", "image/png"] = "image/jpeg"
    data: str = Field(min_length=4, max_length=410_000)


class MapBody(BaseModel):
    page_count: int = Field(ge=1, le=500)
    images: list[ImageIn] = Field(default_factory=list, max_length=MAX_FIELD_IMAGES)
    pages: list[FieldPageIn] = Field(max_length=MAX_FIELD_PAGES)
    spots: list[SpotIn] = Field(min_length=1, max_length=MAX_SPOTS)
    # Idioma del chat: con «en», las preguntas del mapa salen en inglés.
    lang: Literal["es", "en"] | None = None


class SpotMapOut(BaseModel):
    id: str
    owner: str
    party: str | None
    field: str
    question: str
    formula: str | None
    confidence: float


class PartyOut(BaseModel):
    role: str
    printed: bool


class FieldMapOut(BaseModel):
    parties: list[PartyOut]
    me: str | None
    spots: list[SpotMapOut]


class MapResponse(BaseModel):
    map: FieldMapOut
    model: str | None = None
    trace_id: str | None = None


class AnswerFieldIn(BaseModel):
    id: str = Field(min_length=1, max_length=80, pattern=_ID_PATTERN)
    field: str = Field(min_length=1, max_length=20)
    label: str = Field(default="", max_length=MAX_LABEL_CHARS)
    question: str = Field(default="", max_length=MAX_QUESTION_CHARS)


class AnswerBody(BaseModel):
    answer: str = Field(min_length=1, max_length=MAX_ANSWER_CHARS)
    fields: list[AnswerFieldIn] = Field(min_length=1, max_length=MAX_SPOTS)
    today: date | None = None


class ValueOut(BaseModel):
    id: str
    value: str


class AnswerResponse(BaseModel):
    values: list[ValueOut]
    model: str | None = None
    trace_id: str | None = None


def _error(error: AskError) -> JSONResponse:
    return JSONResponse(
        status_code=_STATUS_BY_KIND.get(error.kind, 400),
        content={"detail": error.message, "error": error.code.lower()},
    )


def _model_error(error: Exception, own_key: str) -> HTTPException:
    if isinstance(error, ModelKeyRejected) and own_key:
        return HTTPException(401, detail=_KEY_REJECTED_DETAIL)
    if fields_unavailable():
        return HTTPException(503, detail=_MODEL_ERROR_DETAIL)
    return HTTPException(502, detail=_MODEL_ERROR_DETAIL)


def _ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post(
    "/api/fields/map", response_model=MapResponse, max_body_size=MAX_FIELDS_BODY_BYTES
)
def map_fields(
    body: MapBody,
    http_request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    use_case: Annotated[MapFields, Depends(get_map_fields)],
    x_api_key: Annotated[str | None, Header(alias="X-Api-Key")] = None,
) -> MapResponse | JSONResponse:
    own_key = _own_key(x_api_key)
    try:
        command = MapCommand.create(
            x_client_id,
            _ip(http_request),
            body.page_count,
            [
                FieldPage(p.page, tuple(FieldLine(line.y, line.text) for line in p.lines))
                for p in body.pages
            ],
            [
                FieldSpot(s.id, s.page, s.kind, s.label, s.heading, s.x, s.y, s.w, s.h)
                for s in body.spots
            ],
            [FieldImage(i.page, i.media_type, i.data) for i in body.images],
            language=body.lang or "",
        )
        if own_key:
            with own_key_fields(own_key) as (own_map, _):
                answer = own_map.answer(command)
        else:
            answer = use_case.answer(command)
    except AskError as error:
        return _error(error)
    except ModelUnavailable as error:
        raise _model_error(error, own_key) from error
    return MapResponse(
        map=FieldMapOut(**answer.field_map), model=answer.model, trace_id=answer.trace_id
    )


@router.post(
    "/api/fields/answer",
    response_model=AnswerResponse,
    max_body_size=MAX_FIELDS_BODY_BYTES,
)
def answer_fields(
    body: AnswerBody,
    http_request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    use_case: Annotated[AnswerFields, Depends(get_answer_fields)],
    x_api_key: Annotated[str | None, Header(alias="X-Api-Key")] = None,
) -> AnswerResponse | JSONResponse:
    own_key = _own_key(x_api_key)
    try:
        command = AnswerCommand.create(
            x_client_id,
            _ip(http_request),
            body.answer,
            [AnswerField(f.id, f.field, f.label, f.question) for f in body.fields],
            body.today or date.today(),
        )
        if own_key:
            with own_key_fields(own_key) as (_, own_answer):
                answer = own_answer.answer(command)
        else:
            answer = use_case.answer(command)
    except AskError as error:
        return _error(error)
    except ModelUnavailable as error:
        raise _model_error(error, own_key) from error
    return AnswerResponse(
        values=[ValueOut(**value) for value in answer.values],
        model=answer.model,
        trace_id=answer.trace_id,
    )
