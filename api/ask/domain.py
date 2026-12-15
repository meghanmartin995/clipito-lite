"""Reglas de la caja de peticiones: límites diarios, comando y errores."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date
from typing import Protocol

DAILY_LIMIT_PER_CLIENT = 10
DAILY_LIMIT_PER_IP = 10
DAILY_LIMIT_APP = 500
DAILY_QUESTION_LIMIT = 20
MAX_TRANSLATION_CHARS = 8_000
MAX_DOCUMENT_CHARS = 24_000
MAX_REQUEST_CHARS = 1_000
MONTHLY_BUDGET_USD = 10.0

BLOCKED_MESSAGE = "Solo puedo ayudarte con este documento"
LIMIT_MESSAGE = "Límite de hoy alcanzado"
BUDGET_MESSAGE = "La IA de la demo está en pausa"
ACTIONS_LIMIT_MESSAGE = (
    "Las acciones de hoy se han acabado. Las preguntas siguen funcionando"
)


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


def actions_limit_reached() -> AskError:
    return AskError("ACTIONS_LIMIT_REACHED", "RATE_LIMITED", ACTIONS_LIMIT_MESSAGE)


def budget_exhausted() -> AskError:
    return AskError("BUDGET_EXHAUSTED", "RATE_LIMITED", BUDGET_MESSAGE)


@dataclass(frozen=True)
class PageText:
    """Texto de una página del documento, con su número (desde 1)."""

    number: int
    text: str


def compose_document(
    pages: Sequence[PageText],
    current_page: int | None,
    limit: int = MAX_DOCUMENT_CHARS,
) -> str:
    """Une las páginas en un texto con un bloque por página.

    La actual va primero y marcada; el resto, por número. Al pasar del tope se
    pierde antes el final de las últimas páginas que la actual.
    """
    current = [p for p in pages if p.number == current_page]
    others = sorted((p for p in pages if p.number != current_page), key=_number)
    blocks = []
    for page in (*current, *others):
        mark = " (actual)" if page.number == current_page else ""
        blocks.append(f"[Página {page.number}{mark}]\n{page.text}")
    return "\n\n".join(blocks)[:limit]


def _number(page: PageText) -> int:
    return page.number


def is_blocked_message(text: str) -> bool:
    """Dice si `text` es el mensaje fijo, sin mayúsculas, espacios ni puntuación final."""
    return _normalized(text) == _normalized(BLOCKED_MESSAGE)


def _normalized(text: str) -> str:
    return re.sub(r"[\s.,;:!?¡¿…]+$", "", text.strip()).casefold()


def _check_pages(
    pages: Sequence[PageText], current_page: int | None, page_count: int
) -> None:
    if current_page is not None and not 1 <= current_page <= page_count:
        raise invalid_request("La página actual no existe en el documento")
    if len(pages) > page_count:
        raise invalid_request("Hay más páginas que las del documento")
    numbers = [p.number for p in pages]
    if any(not 1 <= n <= page_count for n in numbers):
        raise invalid_request("Una página no existe en el documento")
    if len(set(numbers)) != len(numbers):
        raise invalid_request("Hay páginas repetidas")


@dataclass(frozen=True)
class AskCommand:
    request: str
    page_text: str
    page_count: int
    client_id: str
    ip: str
    translate_on_server: bool = False

    @classmethod
    def create(
        cls,
        request: str,
        page_text: str,
        page_count: int,
        client_id: str,
        ip: str,
        pages: Sequence[PageText] | None = None,
        current_page: int | None = None,
        translate_on_server: bool = False,
    ) -> AskCommand:
        if not request or not request.strip():
            raise invalid_request("La petición está vacía")
        if len(request) > MAX_REQUEST_CHARS:
            raise invalid_request("La petición es demasiado larga")
        if page_count < 1:
            raise invalid_request("El documento necesita al menos una página")
        _check_pages(pages or (), current_page, page_count)
        if pages:
            text = compose_document(pages, current_page)
        else:
            text = (page_text or "")[:MAX_DOCUMENT_CHARS]
        return cls(request, text, page_count, client_id, ip, translate_on_server)

    def with_texts(self, request: str, page_text: str) -> AskCommand:
        return replace(self, request=request, page_text=page_text)


@dataclass(frozen=True)
class DailyUsage:
    """Peticiones contadas hoy para una persona, una IP y toda la app.

    `client_questions` e `ip_questions` son las preguntas tras el límite de acciones.
    """

    client: int
    ip: int
    app: int
    client_questions: int = 0
    ip_questions: int = 0


@dataclass(frozen=True)
class DailyLimits:
    """Peticiones diarias permitidas por persona, por IP y para toda la app.

    `questions` es la cuota aparte de preguntas por persona y por IP tras el límite.
    """

    client: int = DAILY_LIMIT_PER_CLIENT
    ip: int = DAILY_LIMIT_PER_IP
    app: int = DAILY_LIMIT_APP
    questions: int = DAILY_QUESTION_LIMIT


def is_limit_reached(usage: DailyUsage, limits: DailyLimits) -> bool:
    return (
        usage.client >= limits.client
        or usage.ip >= limits.ip
        or usage.app >= limits.app
    )


def is_question_limit_reached(usage: DailyUsage, limits: DailyLimits) -> bool:
    return (
        usage.client_questions >= limits.questions
        or usage.ip_questions >= limits.questions
        or usage.app >= limits.app
    )


def is_answer_only(tool_calls: Sequence[dict]) -> bool:
    """Dice si hay al menos una llamada y todas son `answer`."""
    return bool(tool_calls) and all(call.get("name") == "answer" for call in tool_calls)


class UsageRepository(Protocol):
    def find(self, day: date, client_id: str, ip: str) -> DailyUsage: ...

    def record(self, day: date, client_id: str, ip: str) -> None: ...

    def record_question(self, day: date, client_id: str, ip: str) -> None: ...


def estimate_cost(
    input_tokens: int, output_tokens: int, price_in: float, price_out: float
) -> float:
    """Coste en dólares; los precios son por millón de tokens."""
    return (input_tokens * price_in + output_tokens * price_out) / 1_000_000


@dataclass(frozen=True)
class MonthlySpend:
    """Gasto en dólares del mes con la clave del servidor y si ya se dio por agotado."""

    spent: float
    exhausted: bool


def month_of(day: date) -> date:
    """Primer día del mes de `day`."""
    return day.replace(day=1)


def is_budget_exhausted(spend: MonthlySpend, budget: float) -> bool:
    return spend.exhausted or spend.spent >= budget


class SpendRepository(Protocol):
    def find(self, month: date) -> MonthlySpend: ...

    def record(self, month: date, cost: float) -> None: ...

    def mark_exhausted(self, month: date) -> None: ...
