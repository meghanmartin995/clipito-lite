"""Entrada HTTP del feedback: `POST /api/feedback`."""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictInt

from api.feedback.application import (
    FeedbackCommand,
    FeedbackUnavailable,
    RecordFeedback,
)
from api.feedback.wiring import get_record_feedback

logger = logging.getLogger(__name__)

router = APIRouter()

_UNAVAILABLE_DETAIL = "No se pudo guardar el feedback"


class FeedbackBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trace_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    value: StrictInt = Field(ge=0, le=1)


class FeedbackResponse(BaseModel):
    recorded: bool


@router.post("/api/feedback", response_model=FeedbackResponse)
def record_feedback(
    body: FeedbackBody,
    record: Annotated[RecordFeedback, Depends(get_record_feedback)],
) -> FeedbackResponse:
    try:
        recorded = record.record(FeedbackCommand(body.trace_id, body.value))
    except FeedbackUnavailable as error:
        logger.warning("No se pudo guardar el feedback", exc_info=False)
        raise HTTPException(502, detail=_UNAVAILABLE_DETAIL) from error
    return FeedbackResponse(recorded=recorded)
