"""Entrada HTTP de la caja de peticiones: `POST /api/ask`.

Con `Accept: text/event-stream`, la respuesta llega en streaming (SSE): eventos `step` (una
herramienta que el modelo empieza a llamar) y `text` (el borrador de la respuesta) mientras
el modelo escribe, y al final un `result` con el mismo cuerpo que la respuesta JSON, ya
validado, o un `error` con el código y el cuerpo que tendría la respuesta JSON. La web solo
ejecuta las llamadas de `result`.
"""

from __future__ import annotations

import json
import logging
import queue
import threading
from collections.abc import Callable, Iterator
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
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
from api.ask.fields_router import router as fields_router
from api.ask.wiring import get_answer_ask, own_key_answer_ask

logger = logging.getLogger(__name__)

router = APIRouter()
EVENT_STREAM = "text/event-stream"
router.include_router(fields_router)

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
    # Modelo que elige la persona; solo estos dos nombres. Sin él, Haiku.
    model: Literal["sonnet", "haiku"] | None = None
    # Idioma en que escribe la persona en el chat; el modelo responde en él.
    lang: Literal["es", "en"] | None = None


class ToolCall(BaseModel):
    name: str
    input: dict[str, Any]


class TranslationOut(BaseModel):
    language: str
    text: str
    partial: bool = False
    # El modelo que tradujo, que puede no ser el que planeó (traduce siempre Haiku).
    model: str | None = None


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
    accept: Annotated[str | None, Header()] = None,
) -> AskResponse | JSONResponse | StreamingResponse:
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
            model_choice=body.model or "",
            language=body.lang or "",
        )
    except AskError as error:
        return _error_response(error)

    def run(on_event: Callable[[dict], None] | None = None) -> AskResponse:
        # Sin streaming, la llamada de siempre, sin avisos.
        extra = {} if on_event is None else {"on_event": on_event}
        if own_key:
            with own_key_answer_ask(own_key) as own_key_use_case:
                return _response(own_key_use_case.answer(command, **extra))
        return _response(answer_ask.answer(command, **extra))

    if EVENT_STREAM in (accept or ""):
        return StreamingResponse(
            _event_stream(run, bool(own_key)),
            media_type=EVENT_STREAM,
            # Sin caché ni búfer de proxy: cada evento sale en cuanto se escribe.
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )
    try:
        return run()
    except AskError as error:
        return _error_response(error)
    except ModelKeyRejected as error:
        if not own_key:
            raise HTTPException(502, detail=_MODEL_ERROR_DETAIL) from error
        raise HTTPException(401, detail=_KEY_REJECTED_DETAIL) from error
    except ModelUnavailable as error:
        raise HTTPException(502, detail=_MODEL_ERROR_DETAIL) from error


def _error_content(error: AskError) -> tuple[int, dict[str, str]]:
    return (
        _STATUS_BY_KIND.get(error.kind, 400),
        {"detail": error.message, "error": error.code.lower()},
    )


def _error_response(error: AskError) -> JSONResponse:
    status, content = _error_content(error)
    return JSONResponse(status_code=status, content=content)


def _response(answer: Any) -> AskResponse:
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


def _failure(error: BaseException, own_key: bool) -> tuple[int, dict[str, str]]:
    """Código y cuerpo que tendría la respuesta JSON de un error."""
    if isinstance(error, AskError):
        return _error_content(error)
    if isinstance(error, ModelKeyRejected) and own_key:
        return 401, {"detail": _KEY_REJECTED_DETAIL}
    if isinstance(error, ModelUnavailable):
        return 502, {"detail": _MODEL_ERROR_DETAIL}
    return 500, {"detail": "Internal Server Error"}


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _event_stream(
    run: Callable[[Callable[[dict], None]], AskResponse], own_key: bool
) -> Iterator[str]:
    """Eventos SSE de una petición: los avances del modelo y, al final, `result` o `error`.

    El caso de uso corre en su propio hilo y deja cada avance en una cola; el generador los
    escribe en orden. La respuesta validada sale solo en `result`.
    """
    events: queue.Queue[tuple[str, Any]] = queue.Queue()

    def work() -> None:
        try:
            events.put(("result", run(lambda event: events.put(("event", event)))))
        except Exception as error:
            if not isinstance(error, (AskError, ModelUnavailable)):
                logger.exception("Error inesperado en la caja de peticiones")
            events.put(("error", error))

    threading.Thread(target=work, daemon=True).start()
    while True:
        kind, value = events.get()
        if kind == "event":
            yield _sse(str(value.get("type", "step")), value)
        elif kind == "result":
            yield _sse("result", value.model_dump())
            return
        else:
            status, content = _failure(value, own_key)
            yield _sse("error", {"status": status, **content})
            return
