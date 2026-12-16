"""Entrada HTTP de la caja de peticiones: `POST /api/ask`."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StrictBool, model_validator

from api.ask.application import (
    AddedItem,
    AnswerAsk,
    AskCommand,
    AskError,
    HistoryTurn,
    ModelKeyRejected,
    ModelUnavailable,
    PageText,
)
from api.ask.wiring import get_answer_ask, own_key_answer_ask

router = APIRouter()

_STATUS_BY_KIND = {
    "VALIDATION": 422,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "RATE_LIMITED": 429,
}
_MODEL_ERROR_DETAIL = "No se pudo atender la petición"
_KEY_REJECTED_DETAIL = "La clave de Anthropic no es válida"
_KEY_SHAPE_DETAIL = "La clave de Anthropic no tiene un formato válido"
_KEY_MAX_LENGTH = 256
# Topes de entrada: lo que pasa de aquí no lo manda la web. El dominio recorta después
# al presupuesto del modelo; el tope del cuerpo frena la petición antes de leerla entera.
MAX_BODY_BYTES = 256 * 1024
MAX_TEXT_CHARS = 50_000
MAX_PAGES = 500
MAX_NOTE_CHARS = 2_000


def _own_key(raw: str | None) -> str:
    """Clave propia sin espacios; vacía si no hay. Un formato inválido da 422 sin el valor."""
    key = (raw or "").strip()
    if len(key) > _KEY_MAX_LENGTH or any(not "!" <= char <= "~" for char in key):
        raise HTTPException(422, detail=_KEY_SHAPE_DETAIL)
    return key


class PageIn(BaseModel):
    page: int = Field(ge=1)
    text: str = Field(default="", max_length=MAX_TEXT_CHARS)


# Lo que la persona añadió a las páginas (#169): tipo, página e id; de una fecha, la fecha.
MAX_ITEMS = 200


class ItemIn(BaseModel):
    type: Literal["signature", "initials", "stamp", "text", "date", "check", "cert"]
    page: int = Field(ge=1)
    id: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9:_-]+$")
    text: str | None = Field(default=None, max_length=40, pattern=r"^[\w ./,-]*$")


# La conversación de este documento (#211): los turnos recientes, enmascarados en la web, y el
# resumen de los más antiguos. Topes por encima de lo que manda la web (6.000 y 3.000).
MAX_HISTORY_TURNS = 40
MAX_HISTORY_CHARS = 8_000
MAX_HISTORY_SUMMARY_CHARS = 4_000
MAX_TURN_REQUEST_CHARS = 1_500
MAX_TURN_RESULT_CHARS = 1_000


class HistoryTurnIn(BaseModel):
    request: str = Field(min_length=1, max_length=MAX_TURN_REQUEST_CHARS)
    result: str = Field(default="", max_length=MAX_TURN_RESULT_CHARS)


class AskBody(BaseModel):
    request: str = Field(min_length=1, max_length=1000)
    page_text: str = Field(default="", max_length=MAX_TEXT_CHARS)
    page_count: int = Field(ge=1)
    pages: list[PageIn] | None = Field(default=None, max_length=MAX_PAGES)
    current_page: int | None = Field(default=None, ge=1)
    translate_on_server: bool = False
    has_signature: StrictBool | None = None
    # Lo que no es una página del documento: hoy, el estado del envío a firmar (#129).
    note: str = Field(default="", max_length=MAX_NOTE_CHARS)
    items: list[ItemIn] | None = Field(default=None, max_length=MAX_ITEMS)
    history: list[HistoryTurnIn] | None = Field(
        default=None, max_length=MAX_HISTORY_TURNS
    )
    history_summary: str = Field(default="", max_length=MAX_HISTORY_SUMMARY_CHARS)

    @model_validator(mode="after")
    def _history_fits(self) -> AskBody:
        total = sum(len(t.request) + len(t.result) for t in self.history or [])
        if total > MAX_HISTORY_CHARS:
            raise ValueError("La conversación es demasiado larga")
        return self


class ToolCall(BaseModel):
    name: str
    input: dict[str, Any]


class TranslationOut(BaseModel):
    language: str
    text: str
    partial: bool = False


class AskResponse(BaseModel):
    blocked: bool
    message: str | None = None
    tool_calls: list[ToolCall]
    trace_id: str | None = None
    model: str | None = None
    translation: TranslationOut | None = None
    route: Literal["rules", "llm"] | None = None


@router.post("/api/ask", response_model=AskResponse, max_body_size=MAX_BODY_BYTES)
def ask(
    body: AskBody,
    http_request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    answer_ask: Annotated[AnswerAsk, Depends(get_answer_ask)],
    x_api_key: Annotated[str | None, Header(alias="X-Api-Key")] = None,
) -> AskResponse | JSONResponse:
    ip = http_request.client.host if http_request.client else "unknown"
    own_key = _own_key(x_api_key)
    try:
        command = AskCommand.create(
            body.request,
            body.page_text,
            body.page_count,
            x_client_id,
            ip,
            pages=[PageText(p.page, p.text) for p in body.pages or []],
            current_page=body.current_page,
            translate_on_server=body.translate_on_server,
            has_signature=body.has_signature,
            note=body.note,
            items=(
                None
                if body.items is None
                else [
                    AddedItem(
                        item.type,
                        item.page,
                        item.id,
                        (item.text or "") if item.type == "date" else "",
                    )
                    for item in body.items
                ]
            ),
            history=[HistoryTurn(t.request, t.result) for t in body.history or []],
            history_summary=body.history_summary,
        )
        if own_key:
            with own_key_answer_ask(own_key) as own_key_use_case:
                answer = own_key_use_case.answer(command)
        else:
            answer = answer_ask.answer(command)
    except AskError as error:
        return JSONResponse(
            status_code=_STATUS_BY_KIND.get(error.kind, 400),
            content={"detail": error.message, "error": error.code.lower()},
        )
    except ModelKeyRejected as error:
        if not own_key:
            raise HTTPException(502, detail=_MODEL_ERROR_DETAIL) from error
        raise HTTPException(401, detail=_KEY_REJECTED_DETAIL) from error
    except ModelUnavailable as error:
        raise HTTPException(502, detail=_MODEL_ERROR_DETAIL) from error
    return AskResponse(
        blocked=answer.blocked,
        message=answer.message,
        tool_calls=answer.tool_calls,
        trace_id=answer.trace_id,
        model=answer.model,
        translation=(
            TranslationOut(**answer.translation) if answer.translation else None
        ),
        route=answer.route,
    )
