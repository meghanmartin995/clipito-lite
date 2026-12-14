"""Valida las llamadas a herramientas que propone el modelo."""

from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, create_model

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
    if name == "answer" and len(inputs["text"]) > limits["answer_max_chars"]:
        return "invalid_input"
    if any(not 1 <= p <= page_count for p in _pages(inputs)):
        return "page_out_of_range"
    return None


def validate(tool_calls: list, page_count: int) -> tuple[list[dict], list[dict]]:
    """Separa las llamadas válidas de las descartadas, con su motivo."""
    if page_count < 1:
        raise ValueError("page_count must be at least 1")
    tools, models, limits = _contract()
    valid: list[dict] = []
    dropped: list[dict] = []
    for index, call in enumerate(tool_calls):
        name = call.get("name") if isinstance(call, dict) else None
        if index >= limits["max_steps"]:
            reason = "too_many_steps"
        else:
            reason = _reason(call, page_count, tools, models, limits)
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
