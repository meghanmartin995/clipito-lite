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
MAX_DOCUMENT_CHARS = 12_000
MIN_REPEATED_LINE_CHARS = 12
REPEATED_LINE_TIMES = 3
MAX_REQUEST_CHARS = 1_000
MONTHLY_BUDGET_USD = 10.0

BLOCKED_MESSAGE = "Solo puedo ayudarte con este documento"
LIMIT_MESSAGE = "Límite de hoy alcanzado"
BUDGET_MESSAGE = "La IA de la demo está en pausa"
ACTIONS_LIMIT_MESSAGE = (
    "Las acciones de hoy se han acabado. Las preguntas siguen funcionando"
)
# Respuesta fija cuando el plan pasa de `max_steps` (8) de shared/tools.json.
TOO_MANY_STEPS_MESSAGE = "Pide como mucho 8 pasos a la vez."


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
    return compact_document("\n\n".join(blocks))[:limit]


_PAGE_MARK = re.compile(r"^(\[Página \d+( \(actual\))?\]|Página \d+( \(actual\))?)$")


def compact_document(text: str) -> str:
    """Quita ruido del texto: espacios de más, líneas vacías seguidas y líneas largas repetidas.

    Una línea de `MIN_REPEATED_LINE_CHARS` o más que aparece `REPEATED_LINE_TIMES` veces
    o más se queda en su primera aparición. Las marcas de página no se quitan.
    """
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    counts: dict[str, int] = {}
    for line in lines:
        counts[line] = counts.get(line, 0) + 1
    seen: set[str] = set()
    kept: list[str] = []
    for line in lines:
        repeated = (
            len(line) >= MIN_REPEATED_LINE_CHARS
            and counts[line] >= REPEATED_LINE_TIMES
            and not _PAGE_MARK.match(line)
        )
        if repeated:
            if line in seen:
                continue
            seen.add(line)
        if not line and kept and not kept[-1]:
            continue
        kept.append(line)
    return "\n".join(kept).strip("\n")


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
            text = compact_document(page_text or "")[:MAX_DOCUMENT_CHARS]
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


def too_many_steps_answer() -> dict:
    """La llamada `answer` que sustituye a un plan de demasiados pasos."""
    return {"name": "answer", "input": {"text": TOO_MANY_STEPS_MESSAGE}}


def is_answer_only(tool_calls: Sequence[dict]) -> bool:
    """Dice si hay al menos una llamada y todas son `answer`."""
    return bool(tool_calls) and all(call.get("name") == "answer" for call in tool_calls)


class UsageRepository(Protocol):
    def find(self, day: date, client_id: str, ip: str) -> DailyUsage: ...

    def record(self, day: date, client_id: str, ip: str) -> None: ...

    def record_question(self, day: date, client_id: str, ip: str) -> None: ...


# Herramientas cuyo texto ve la persona tal cual: la respuesta y la pregunta de vuelta.
_TEXT_TOOLS = frozenset({"answer", "ask_user"})
# Datos que identifican a alguien por un número o un código (los tipos de `api/guards/pii.py`).
IDENTIFIER_KINDS = frozenset({"dni", "nie", "iban", "email", "phone", "card", "plate"})
# Lo que ve la persona en lugar de un identificador del documento que no escribió ella.
HIDDEN_VALUE = "•••"
_API_MARKER = re.compile(r"\{\{([a-z]+)_\d+\}\}")


def restore_text(text: str, mapping: dict[str, str]) -> str:
    """Devuelve a su valor cada marcador `{{tipo_n}}` de `mapping`; deja los demás."""
    return _API_MARKER.sub(lambda m: mapping.get(m.group(0), m.group(0)), text)


def restore_markers(
    tool_calls: Sequence[dict], mapping: dict[str, str], request: str
) -> list[dict]:
    """Copias de las llamadas sin marcadores, para la respuesta al navegador.

    `mapping` es `{marcador: valor}` y `request`, la petición original. En las entradas de
    las herramientas, cada marcador vuelve a su valor. En el texto de `answer` y `ask_user`
    vuelven los nombres, los lugares y las direcciones; un identificador del documento (DNI,
    NIE, IBAN, tarjeta, matrícula, correo o teléfono) vuelve solo si la persona lo escribió en
    su petición, y si no, se ve como `HIDDEN_VALUE`, igual que un marcador desconocido: la
    caja no repite el número de otra persona y nunca enseña un marcador. Las llamadas de
    entrada no cambian: la traza las guarda enmascaradas.
    """
    typed = {marker for marker, value in mapping.items() if value and value in request}

    def visible(match: re.Match) -> str:
        marker = match.group(0)
        if marker not in mapping:
            return HIDDEN_VALUE
        if match.group(1) in IDENTIFIER_KINDS and marker not in typed:
            return HIDDEN_VALUE
        return mapping[marker]

    def restore(value, *, shown: bool):
        if isinstance(value, str):
            if shown:
                return _API_MARKER.sub(visible, value)
            return restore_text(value, mapping)
        if isinstance(value, list):
            return [restore(item, shown=shown) for item in value]
        if isinstance(value, dict):
            return {key: restore(item, shown=shown) for key, item in value.items()}
        return value

    return [
        {
            **call,
            "input": restore(call["input"], shown=call.get("name") in _TEXT_TOOLS),
        }
        if "input" in call
        else dict(call)
        for call in tool_calls
    ]


def estimate_cost(
    input_tokens: int,
    output_tokens: int,
    price_in: float,
    price_out: float,
    *,
    cache_read_tokens: int = 0,
    cache_write_tokens: int = 0,
    price_cache_read: float = 0.0,
    price_cache_write: float = 0.0,
) -> float:
    """Coste en dólares; los precios son por millón de tokens."""
    return (
        input_tokens * price_in
        + output_tokens * price_out
        + cache_read_tokens * price_cache_read
        + cache_write_tokens * price_cache_write
    ) / 1_000_000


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
