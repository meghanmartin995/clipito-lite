"""Entrada HTTP de la caja de peticiones: `POST /api/ask`."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

from api.ask.application import (
    AnswerAsk,
    AskCommand,
    AskError,
    ModelUnavailable,
    PageText,
)
from api.ask.wiring import get_answer_ask

router = APIRouter()

_STATUS_BY_KIND = {
    "VALIDATION": 422,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "RATE_LIMITED": 429,
}
_MODEL_ERROR_DETAIL = "No se pudo atender la petición"


class PageIn(BaseModel):
    page: int = Field(ge=1)
    text: str = ""


class AskBody(BaseModel):
    request: str = Field(min_length=1, max_length=1000)
    page_text: str = ""
    page_count: int = Field(ge=1)
    pages: list[PageIn] | None = None
    current_page: int | None = Field(default=None, ge=1)


class ToolCall(BaseModel):
    name: str
    input: dict[str, Any]


class AskResponse(BaseModel):
    blocked: bool
    message: str | None = None
    tool_calls: list[ToolCall]
    trace_id: str | None = None


@router.post("/api/ask", response_model=AskResponse)
def ask(
    body: AskBody,
    http_request: Request,
    x_client_id: Annotated[
        str, Header(alias="X-Client-Id", min_length=1, max_length=100)
    ],
    answer_ask: Annotated[AnswerAsk, Depends(get_answer_ask)],
) -> AskResponse:
    ip = http_request.client.host if http_request.client else "unknown"
    try:
        command = AskCommand.create(
            body.request,
            body.page_text,
            body.page_count,
            x_client_id,
            ip,
            pages=[PageText(p.page, p.text) for p in body.pages or []],
            current_page=body.current_page,
        )
        answer = answer_ask.answer(command)
    except AskError as error:
        raise HTTPException(
            _STATUS_BY_KIND.get(error.kind, 400), detail=error.message
        ) from error
    except ModelUnavailable as error:
        raise HTTPException(502, detail=_MODEL_ERROR_DETAIL) from error
    return AskResponse(
        blocked=answer.blocked,
        message=answer.message,
        tool_calls=answer.tool_calls,
        trace_id=answer.trace_id,
    )
