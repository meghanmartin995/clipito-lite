"""Validación con Pydantic de lo que devuelve el modelo en `map_fields` y `answer_fields` (#224).

Cada hueco se valida por separado: uno que no cumple el esquema se descarta y los demás siguen.
Un id que no estaba en la petición, uno repetido o un valor que no tiene la forma de su tipo
también se descartan; la web usa las reglas para lo que falte.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from api.ask.fields_domain import (
    MAX_QUESTION_CHARS,
    MAX_ROLE_CHARS,
    MAX_SPOTS,
    MAX_VALUE_CHARS,
    clean_question,
    value_fits,
)

Owner = Literal["me", "other_party", "booking", "skip"]
FieldType = Literal[
    "name",
    "dni",
    "address",
    "email",
    "phone",
    "iban",
    "date",
    "datetime",
    "checkin",
    "checkout",
    "nights",
    "price",
    "supplement",
    "total",
    "deposit",
    "count",
    "text",
]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)


class SpotMap(_Strict):
    id: str = Field(min_length=1, max_length=80)
    owner: Owner
    party: str | None = Field(default=None, max_length=MAX_ROLE_CHARS)
    field: FieldType
    question: str = Field(default="", max_length=MAX_QUESTION_CHARS * 2)
    formula: Literal["nights", "total"] | None = None
    confidence: float = Field(ge=0, le=1)


class Party(_Strict):
    role: str = Field(min_length=1, max_length=MAX_ROLE_CHARS)
    printed: bool = False


class FieldValue(_Strict):
    id: str = Field(min_length=1, max_length=80)
    value: str = Field(min_length=1, max_length=MAX_VALUE_CHARS)


def _items(raw: Any, key: str) -> list:
    value = raw.get(key) if isinstance(raw, dict) else None
    return value if isinstance(value, list) else []


def clean_field_map(raw: Any, spot_ids: frozenset[str]) -> tuple[dict, list[dict]]:
    """El mapa válido y lo descartado (`{"index", "reason"}`), sin los datos del hueco."""
    dropped: list[dict] = []
    spots: list[dict] = []
    seen: set[str] = set()
    for index, item in enumerate(_items(raw, "spots")[:MAX_SPOTS]):
        try:
            spot = SpotMap.model_validate(item)
        except ValidationError:
            dropped.append({"index": index, "reason": "invalid_spot"})
            continue
        if spot.id not in spot_ids or spot.id in seen:
            dropped.append({"index": index, "reason": "unknown_spot"})
            continue
        seen.add(spot.id)
        data = spot.model_dump()
        data["question"] = clean_question(spot.question, spot.field)
        spots.append(data)
    parties: list[dict] = []
    for item in _items(raw, "parties")[:4]:
        try:
            parties.append(Party.model_validate(item).model_dump())
        except ValidationError:
            dropped.append({"index": -1, "reason": "invalid_party"})
    roles = {party["role"] for party in parties}
    me = raw.get("me") if isinstance(raw, dict) else None
    me = me.strip() if isinstance(me, str) and me.strip() in roles else None
    return {"parties": parties, "me": me, "spots": spots}, dropped


def clean_values(
    raw: Any, fields: dict[str, str]
) -> tuple[list[dict], list[dict]]:
    """Los valores válidos, cada uno con la forma de su tipo (`fields`: id -> tipo)."""
    dropped: list[dict] = []
    values: list[dict] = []
    seen: set[str] = set()
    for index, item in enumerate(_items(raw, "values")[:MAX_SPOTS]):
        try:
            value = FieldValue.model_validate(item)
        except ValidationError:
            dropped.append({"index": index, "reason": "invalid_value"})
            continue
        field = fields.get(value.id)
        if field is None or value.id in seen:
            dropped.append({"index": index, "reason": "unknown_spot"})
            continue
        if not value_fits(field, value.value):
            dropped.append({"index": index, "reason": "wrong_type"})
            continue
        seen.add(value.id)
        values.append(value.model_dump())
    return values, dropped
