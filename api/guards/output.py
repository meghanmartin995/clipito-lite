"""Valida las llamadas a herramientas que propone el modelo."""

from __future__ import annotations

import json
import os
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, create_model

from api.guards import topic

DEFAULT_TOOLS_JSON = Path(__file__).resolve().parents[2] / "shared" / "tools.json"
PAGE_KEYS = ("pages", "page", "from", "to")

_SCALARS: dict[str, type] = {"string": str, "integer": int, "boolean": bool}


def _field_type(schema: dict[str, Any]) -> Any:
    if "enum" in schema:
        return Literal[tuple(schema["enum"])]  # type: ignore[valid-type]
    kind = schema.get("type")
    if kind == "array":
        return list[_field_type(schema.get("items", {}))]
    if kind == "object":
        return _object_model(schema, "Item")
    return _SCALARS.get(kind, Any)


def _constraints(schema: dict[str, Any]) -> dict[str, Any]:
    names = {
        "minimum": "ge",
        "maximum": "le",
        "minLength": "min_length",
        "maxLength": "max_length",
        "minItems": "min_length",
        "maxItems": "max_length",
    }
    return {names[k]: v for k, v in schema.items() if k in names}


def _annotated(schema: dict[str, Any]) -> Any:
    kind = schema.get("type")
    if kind == "array":
        item = schema.get("items", {})
        inner = Any
        if "enum" in item or item.get("type") in _SCALARS:
            inner = Annotated[_field_type(item), Field(**_constraints(item))]
        elif item.get("type") == "object":
            inner = _field_type(item)
        return list[inner]
    return _field_type(schema)


def _object_model(schema: dict[str, Any], name: str) -> type[BaseModel]:
    """Modelo estricto de un objeto del esquema; sirve para la entrada y para sus objetos anidados."""
    required = set(schema.get("required", []))
    fields: dict[str, Any] = {}
    for key, prop in schema.get("properties", {}).items():
        default = ... if key in required else None
        fields[key] = (
            _annotated(prop) if key in required else _annotated(prop) | None,
            Field(default, **_constraints(prop)),
        )
    forbid = schema.get("additionalProperties") is False
    config = ConfigDict(extra="forbid" if forbid else "ignore", strict=True)
    return create_model(name, __config__=config, **fields)


def _build_model(tool: dict[str, Any]) -> type[BaseModel]:
    return _object_model(tool["input_schema"], f"Input_{tool['name']}")


@lru_cache(maxsize=1)
def _contract() -> tuple[dict[str, dict], dict[str, type[BaseModel]], dict]:
    path = Path(os.environ.get("TOOLS_JSON") or DEFAULT_TOOLS_JSON)
    data = json.loads(path.read_text(encoding="utf-8"))
    tools = {t["name"]: t for t in data["tools"]}
    models = {name: _build_model(t) for name, t in tools.items()}
    return tools, models, data["limits"]


def _pages(inputs: dict[str, Any]) -> list[int]:
    found: list[int] = []
    for key in PAGE_KEYS:
        value = inputs.get(key)
        if isinstance(value, list):
            found.extend(v for v in value if isinstance(v, int))
        elif isinstance(value, int) and not isinstance(value, bool):
            found.append(value)
    # La página de cada cita de `answer` también tiene que existir.
    for item in inputs.get("evidence") or []:
        if isinstance(item, dict) and isinstance(item.get("page"), int):
            found.append(item["page"])
    return found


def _reason(
    call: Any, page_count: int, tools: dict, models: dict, limits: dict
) -> str | None:
    if not isinstance(call, dict):
        return "invalid_input"
    name = call.get("name")
    inputs = call.get("input")
    if not isinstance(name, str) or not isinstance(inputs, dict):
        return "invalid_input"
    if name not in tools:
        return "unknown_tool"
    if not tools[name].get("demo"):
        return "not_in_demo"
    try:
        models[name].model_validate(inputs)
    except ValidationError:
        return "invalid_input"
    # El PRD pide respuestas de menos de `answer_max_chars` caracteres.
    if name == "answer" and len(inputs["text"]) >= limits["answer_max_chars"]:
        return "invalid_input"
    if any(not 1 <= p <= page_count for p in _pages(inputs)):
        return "page_out_of_range"
    return None


def validate(tool_calls: list, page_count: int) -> tuple[list[dict], list[dict]]:
    """Separa las llamadas válidas de las descartadas, con su motivo.

    Un plan de más de `max_steps` pasos se descarta entero: cada llamada conserva su
    motivo si lo tiene y las demás llevan `too_many_steps`.
    """
    if page_count < 1:
        raise ValueError("page_count must be at least 1")
    tools, models, limits = _contract()
    too_many = len(tool_calls) > limits["max_steps"]
    valid: list[dict] = []
    dropped: list[dict] = []
    for index, call in enumerate(tool_calls):
        name = call.get("name") if isinstance(call, dict) else None
        reason = _reason(call, page_count, tools, models, limits)
        if reason is None and too_many:
            reason = "too_many_steps"
        if reason is None:
            valid.append(call)
        else:
            dropped.append(
                {
                    "index": index,
                    "name": name if isinstance(name, str) else None,
                    "reason": reason,
                }
            )
    return valid, dropped


_MARKER = re.compile(r"\{\{[^{}]*\}\}")
_NUMBER = re.compile(r"(?<![\d.,])\d{2,}(?!\d|[.,]\d)")
_WORD = re.compile(r"[a-z]{5,}")
# Palabras que una evasiva comparte con cualquier documento o con la app.
_GENERIC_WORDS = frozenset(
    {
        "puedo",
        "puedes",
        "puede",
        "ayudarte",
        "ayudar",
        "ayuda",
        "ayudo",
        "documento",
        "documentos",
        "pagina",
        "paginas",
        "solo",
        "sobre",
        "tengo",
        "tienes",
        "tiene",
        "estoy",
        "estas",
        "hacer",
        "haces",
        "quieres",
        "necesitas",
        "claro",
        "cualquier",
        "pregunta",
        "preguntas",
        "ademas",
        "aqui",
        "otra",
        "otras",
        "cosas",
        "cosa",
        "texto",
        "document",
        "documents",
        "page",
        "pages",
        "only",
        "other",
        "things",
        "help",
        "sorry",
        "cannot",
        "there",
    }
)


def _content_words(text: str) -> set[str]:
    return set(_WORD.findall(topic.plain(text))) - _GENERIC_WORDS


# El mensaje fijo de fuera de tema (`BLOCKED_MESSAGE` de api/ask/domain.py), en minúsculas y
# sin tildes.
_REFUSAL = "solo puedo ayudarte con este documento"

# Una pregunta de vuelta: una respuesta corta, sin cifras, que empieza por una pregunta a la
# persona («¿Qué quieres cambiar? Dime qué parte y lo corrijo»). No dice nada ajeno.
CLARIFYING_MAX_CHARS = 160
_OPENING_QUESTION = re.compile(r"¿[^.!?¿]+\?|[^.!?¿]+\?")


def is_clarifying_question(text: str) -> bool:
    """Dice si el texto es una pregunta corta de vuelta a la persona: empieza por una
    pregunta, no pasa de `CLARIFYING_MAX_CHARS` y no lleva cifras."""
    text = text.strip()
    return (
        0 < len(text) <= CLARIFYING_MAX_CHARS
        and not any(c.isdigit() for c in text)
        and _OPENING_QUESTION.match(text) is not None
    )


def check_answer(request: str, text: str, document: str) -> str | None:
    """Devuelve `"off_topic"` si el texto de un `answer` no trata del documento.

    Una petición que nombra el documento o una acción de la app y no pide nada ajeno
    nunca se bloquea; un dato suelto («fecha», «precio») no basta para nombrarlo. Una
    pregunta corta de vuelta a una petición que no pide nada ajeno tampoco (#182). Si no,
    una respuesta que empieza por la negativa fija se bloquea aunque siga con más texto. Si
    no, el texto tiene que compartir con el documento o con las acciones de la app un
    marcador, un número de dos o más cifras o una palabra de contenido.
    """
    if not topic.asks_off_topic(request) and (
        topic.names_document(request) or is_clarifying_question(text)
    ):
        return None
    if topic.plain(text).strip().startswith(_REFUSAL):
        # La negativa fija con una frase de más («… Lo que sí puedo hacer es…») a una
        # petición que no nombra el documento: es la misma negativa (#182).
        return "off_topic"
    tools, _, _ = _contract()
    corpus = " ".join(
        [document]
        + [f"{t['name']} {t['description']}" for t in tools.values() if t.get("demo")]
    )
    if set(_MARKER.findall(text)) & set(_MARKER.findall(corpus)):
        return None
    if set(_NUMBER.findall(text)) & set(_NUMBER.findall(corpus)):
        return None
    if _content_words(text) & _content_words(corpus):
        return None
    return "off_topic"


# Guardrail 3 con citas: cada `answer` sobre el contenido trae en `evidence` una o dos
# citas literales, y la API comprueba que están en el texto del documento enmascarado,
# el mismo que vio el modelo.
QUOTE_NOT_FOUND = "quote_not_found"
QUOTE_MISSING = "quote_missing"
MIN_QUOTE_WORDS = 2

# Preguntas meta: no tratan del contenido del documento, así que se responden sin cita
# y siguen la regla de hoy (`check_answer`). Se comparan en minúsculas y sin tildes.
META_QUESTIONS: dict[str, re.Pattern[str]] = {
    # «¿Cuántas páginas tiene?», «número de páginas», "how many pages".
    "page_count": re.compile(
        r"\b(cuant[ao]s (paginas|hojas)|numero de (paginas|hojas)"
        r"|how many pages|number of pages|page count)\b"
    ),
    # «¿Qué puedes hacer?», «¿en qué me ayudas?», «ayuda», "what can you do", "help".
    "capabilities": re.compile(
        r"\b(que (puedes|sabes|podes) hacer|que haces|en que (me )?(puedes )?ayuda\w*"
        r"|como (te uso|funciona(s)?|se usa)|para que sirves"
        r"|what can you do|what do you do|how (do i use (you|this)|does (this|it) work)"
        r"|what are you for)\b"
        r"|^(ayuda|help|menu)$"
    ),
}

# Forma de pregunta: signos de interrogación, o una palabra interrogativa o un verbo de
# explicar al principio de la petición.
_QUESTION_START = re.compile(
    r"^(que|cual|cuales|cuanto|cuanta|cuantos|cuantas|quien|quienes|cuando|donde|como"
    r"|por que|para que|hay|existe|puedo|debo|tengo que|se puede"
    r"|explica\w*|resum\w+|dime|dinos|cuentame|describe\w*|aclara\w*"
    r"|what|which|who|whom|whose|when|where|why|how|explain|summari[sz]e|tell me"
    r"|describe|is (it|there|the|this)|are (there|the|these)|does (it|the|this)"
    r"|do (i|we|you)|did (i|we|you|they)|can i|must i|should i)\b"
)
QUOTE_EDGES = "\"'«»“”„‘’‚‹›…. "
_TYPOGRAPHY = str.maketrans(
    {
        "“": '"',
        "”": '"',
        "„": '"',
        "«": '"',
        "»": '"',
        "‘": "'",
        "’": "'",
        "‚": "'",
        "‹": "'",
        "›": "'",
        "–": "-",
        "—": "-",
        "‐": "-",
        "‑": "-",
        "−": "-",
        "…": "...",
    }
)
_LINE_BREAK_HYPHEN = re.compile(r"(?<=\w)-[ \t]*\n\s*(?=\w)")
_INNER_HYPHEN = re.compile(r"(?<=\w)-(?=\w)")
_BLANKS = re.compile(r"_{2,}")
_DOTS = re.compile(r"\.{3,}")
_SPACES = re.compile(r"\s+")
# La nota que la app pone detrás de las páginas con el estado del envío a firmar
# (`sendContext` de web/src/send/service.js) empieza con esta línea. Una cita de la nota sale
# con `"source": SEND_STATUS` y sin página.
SEND_STATUS = "send_status"
SEND_STATUS_HEADING = "Estado del envío a firmar de este documento:"
_SEND_STATUS_LINE = re.compile(
    rf"^[ \t]*{re.escape(SEND_STATUS_HEADING)}[ \t]*$", re.MULTILINE
)
# Marca de página de `compose_document` («[Página 2 (actual)]») o de la web («Página 2»).
_PAGE_LINE = re.compile(
    r"^[ \t]*\[?(?:p[aá]gina|page) (\d+)(?: \([^)\n]*\))?\]?[ \t]*$",
    re.IGNORECASE | re.MULTILINE,
)


def normalize(text: str) -> str:
    """Texto para comparar citas: NFKC, sin guiones blandos ni de final de línea,
    comillas y rayas simples, huecos y puntos suspensivos unidos, minúsculas y un
    solo espacio entre palabras."""
    value = unicodedata.normalize("NFKC", text).replace("­", "")
    value = _LINE_BREAK_HYPHEN.sub("", value.translate(_TYPOGRAPHY))
    value = _INNER_HYPHEN.sub("", value)
    value = _DOTS.sub("...", _BLANKS.sub("__", value))
    return _SPACES.sub(" ", value.casefold()).strip()


def _page_blocks(document: str) -> list[tuple[int | str | None, str]]:
    """Parte el documento por sus marcas de página y por la cabecera de la nota del
    envío (`SEND_STATUS`, que no es una página); sin marcas, un solo bloque sin número."""
    marks = sorted(
        [*_PAGE_LINE.finditer(document), *_SEND_STATUS_LINE.finditer(document)],
        key=lambda mark: mark.start(),
    )
    if not marks:
        return [(None, document)]
    blocks: list[tuple[int | str | None, str]] = []
    if document[: marks[0].start()].strip():
        blocks.append((None, document[: marks[0].start()]))
    for index, mark in enumerate(marks):
        end = marks[index + 1].start() if index + 1 < len(marks) else len(document)
        label = SEND_STATUS if mark.re is _SEND_STATUS_LINE else int(mark.group(1))
        blocks.append((label, document[mark.end() : end]))
    return blocks


def find_quote(quote: str, document: str, page: int) -> int | str | None:
    """Página donde está la cita, `SEND_STATUS` si solo está en la nota del envío, o
    `None` si no está o tiene menos de dos palabras.

    Con marcas de página, prefiere `page` si la cita está en ella y, si no, la primera
    página donde aparece. Sin marcas, el documento es una página y la cita conserva `page`.
    La nota del envío la escribe la app, no está en ninguna página: una cita que solo está
    en ella nunca lleva número de página.
    """
    wanted = normalize(quote.strip(QUOTE_EDGES))
    if len(wanted.split()) < MIN_QUOTE_WORDS:
        return None
    found = [
        label for label, text in _page_blocks(document) if wanted in normalize(text)
    ]
    pages = [label for label in found if label != SEND_STATUS]
    if not pages:
        return SEND_STATUS if found else None
    if page in pages or None in pages:
        return page
    return pages[0]


def is_meta_question(request: str) -> bool:
    """Dice si la petición pregunta algo que no está en el contenido (`META_QUESTIONS`)."""
    text = topic.plain(request).strip(" ¿?¡!.")
    return any(pattern.search(text) for pattern in META_QUESTIONS.values())


def asks_about_content(request: str) -> bool:
    """Dice si la petición es una pregunta sobre el contenido del documento.

    Tiene forma de pregunta (signos de interrogación, o una palabra interrogativa o un
    verbo como «explica», «resume» o «dime» al principio) y no es una pregunta meta.
    Una orden («Borra la página 7», «Arregla esto») no lo es aunque se responda con texto.
    """
    text = topic.plain(request).strip()
    is_question = (
        "?" in text or "¿" in text or bool(_QUESTION_START.search(text.strip(" ¡!.,")))
    )
    return is_question and not is_meta_question(request)


def check_quotes(
    request: str, evidence: list[dict] | None, document: str
) -> tuple[str | None, list[dict]]:
    """Comprueba las citas de un `answer` contra el documento enmascarado.

    Devuelve `(None, citas)` si pasa, con cada cita en la página donde está, o con
    `"source": SEND_STATUS` y sin página si solo está en la nota del envío;
    `(QUOTE_NOT_FOUND, [])` si una cita no está en el documento, y `(QUOTE_MISSING, [])`
    si la petición pregunta por el contenido y la respuesta no trae citas. Una respuesta
    sin citas a una pregunta meta o a una orden pasa: sigue la regla de hoy. Las
    respuestas fijas («No lo encuentro en el documento»…) las aparta antes quien llama.
    """
    if not evidence:
        return (QUOTE_MISSING, []) if asks_about_content(request) else (None, [])
    located: list[dict] = []
    for item in evidence:
        page = find_quote(str(item.get("quote", "")), document, int(item["page"]))
        if page is None:
            return QUOTE_NOT_FOUND, []
        if page == SEND_STATUS:
            located.append({"quote": item["quote"], "source": SEND_STATUS})
        else:
            located.append({"quote": item["quote"], "page": page})
    return None, located
