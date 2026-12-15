"""Valida las llamadas a herramientas que propone el modelo."""

from __future__ import annotations

import json
import os
import re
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
        return list[inner]
    return _field_type(schema)


def _build_model(tool: dict[str, Any]) -> type[BaseModel]:
    schema = tool["input_schema"]
    required = set(schema.get("required", []))
    fields: dict[str, Any] = {}
    for name, prop in schema.get("properties", {}).items():
        default = ... if name in required else None
        fields[name] = (
            _annotated(prop) if name in required else _annotated(prop) | None,
            Field(default, **_constraints(prop)),
        )
    forbid = schema.get("additionalProperties") is False
    config = ConfigDict(extra="forbid" if forbid else "ignore", strict=True)
    return create_model(f"Input_{tool['name']}", __config__=config, **fields)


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


def check_answer(request: str, text: str, document: str) -> str | None:
    """Devuelve `"off_topic"` si el texto de un `answer` no trata del documento.

    Una petición que nombra el documento o una acción de la app y no pide nada ajeno
    nunca se bloquea; un dato suelto («fecha», «precio») no basta para nombrarlo. Si
    no, el texto tiene que compartir con el documento o con las acciones de la app un
    marcador, un número de dos o más cifras o una palabra de contenido.
    """
    if topic.names_document(request) and not topic.asks_off_topic(request):
        return None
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
