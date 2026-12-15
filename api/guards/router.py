"""Endpoint del filtro de tema. Lo monta la issue de `/api/ask`."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from api.guards.topic import check

router = APIRouter()

# Como `request` en `/api/ask`; el cuerpo no necesita más.
MAX_REQUEST_CHARS = 1000
MAX_BODY_BYTES = 16 * 1024


class GuardRequest(BaseModel):
    request: str = Field(max_length=MAX_REQUEST_CHARS)


class GuardResult(BaseModel):
    allowed: bool
    reason: str
    source: str


@router.post("/api/guard", response_model=GuardResult, max_body_size=MAX_BODY_BYTES)
def guard(body: GuardRequest) -> GuardResult:
    return GuardResult(**check(body.request))
