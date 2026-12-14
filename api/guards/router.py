"""Endpoint del filtro de tema. Lo monta la issue de `/api/ask`."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from api.guards.topic import check

router = APIRouter()


class GuardRequest(BaseModel):
    request: str


class GuardResult(BaseModel):
    allowed: bool
    reason: str
    source: str


@router.post("/api/guard", response_model=GuardResult)
def guard(body: GuardRequest) -> GuardResult:
    return GuardResult(**check(body.request))
