"""Reglas de la caja de peticiones: límites diarios, comando y errores."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date
from typing import Protocol

DAILY_LIMIT_PER_CLIENT = 10
DAILY_LIMIT_PER_IP = 10
DAILY_LIMIT_APP = 500
MAX_PAGE_CHARS = 12_000
MAX_REQUEST_CHARS = 1_000

BLOCKED_MESSAGE = "Solo puedo ayudarte con este documento"
LIMIT_MESSAGE = "Límite de hoy alcanzado"


class AskError(Exception):
    """Error de negocio del módulo, con `code` y `kind` estables."""

    def __init__(self, code: str, kind: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.kind = kind
        self.message = message


def invalid_request(message: str) -> AskError:
    return AskError("INVALID_REQUEST", "VALIDATION", message)


def limit_reached() -> AskError:
    return AskError("LIMIT_REACHED", "RATE_LIMITED", LIMIT_MESSAGE)


@dataclass(frozen=True)
class AskCommand:
    request: str
    page_text: str
    page_count: int
    client_id: str
    ip: str

    @classmethod
    def create(
        cls, request: str, page_text: str, page_count: int, client_id: str, ip: str
    ) -> AskCommand:
        if not request or not request.strip():
            raise invalid_request("La petición está vacía")
        if len(request) > MAX_REQUEST_CHARS:
            raise invalid_request("La petición es demasiado larga")
        if page_count < 1:
            raise invalid_request("El documento necesita al menos una página")
        return cls(
            request, (page_text or "")[:MAX_PAGE_CHARS], page_count, client_id, ip
        )

    def with_texts(self, request: str, page_text: str) -> AskCommand:
        return replace(self, request=request, page_text=page_text)


@dataclass(frozen=True)
class DailyUsage:
    """Peticiones contadas hoy para una persona, una IP y toda la app."""

    client: int
    ip: int
    app: int


@dataclass(frozen=True)
class DailyLimits:
    """Peticiones diarias permitidas por persona, por IP y para toda la app."""

    client: int = DAILY_LIMIT_PER_CLIENT
    ip: int = DAILY_LIMIT_PER_IP
    app: int = DAILY_LIMIT_APP


def is_limit_reached(usage: DailyUsage, limits: DailyLimits) -> bool:
    return (
        usage.client >= limits.client
        or usage.ip >= limits.ip
        or usage.app >= limits.app
    )


class UsageRepository(Protocol):
    def find(self, day: date, client_id: str, ip: str) -> DailyUsage: ...

    def record(self, day: date, client_id: str, ip: str) -> None: ...


def estimate_cost(
    input_tokens: int, output_tokens: int, price_in: float, price_out: float
) -> float:
    """Coste en dólares; los precios son por millón de tokens."""
    return (input_tokens * price_in + output_tokens * price_out) / 1_000_000
