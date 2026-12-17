"""Casos de uso del mapa de huecos y de las respuestas guiadas (#224).

Usan los frenos de la caja (`AnswerAsk.metered`): cada llamada cuenta como una petición de IA,
pasa por el presupuesto, la pausa y los límites del día, se enmascara con Presidio antes de ir
al modelo, queda en la traza enmascarada y su salida se valida con Pydantic.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from api.ask.application import AnswerAsk, AskTrace, ModelReply, ModelUnavailable
from api.ask.fields_domain import (
    AnswerCommand,
    FieldImage,
    MapCommand,
    compose_answer_request,
    compose_field_document,
    document_texts,
)
from api.ask.fields_schema import clean_field_map, clean_values

_SEPARATOR_MARK = "␞"
_SEPARATOR = f"\n{_SEPARATOR_MARK}\n"
_MARKER = re.compile(r"\{\{[^{}]*\}\}")


class FieldModel(Protocol):
    def map_fields(
        self, document: str, images: Sequence[FieldImage] = (), language: str = ""
    ) -> ModelReply: ...

    def answer_fields(self, request: str) -> ModelReply: ...


@dataclass(frozen=True)
class FieldMapAnswer:
    field_map: dict
    model: str | None
    trace_id: str | None


@dataclass(frozen=True)
class FieldValuesAnswer:
    values: list[dict]
    model: str | None
    trace_id: str | None


def _tool_input(reply: ModelReply, name: str) -> Any:
    for call in reply.tool_calls:
        if call.get("name") == name:
            return call.get("input")
    return None


def _mask_all(meter: AnswerAsk, texts: list[str]) -> tuple[list[str], dict[str, str]]:
    """Enmascara los textos juntos, con un solo mapa, y los devuelve en el mismo orden."""
    joined, mapping = meter.mask(
        _SEPARATOR.join(text.replace(_SEPARATOR_MARK, "") for text in texts)
    )
    parts = joined.split(_SEPARATOR)
    if len(parts) != len(texts):
        raise ModelUnavailable("No se pudo enmascarar el documento")
    return parts, mapping


def _restore(value: Any, mapping: dict[str, str]) -> Any:
    if isinstance(value, str):
        return _MARKER.sub(lambda m: mapping.get(m.group(0), m.group(0)), value)
    if isinstance(value, list):
        return [_restore(item, mapping) for item in value]
    if isinstance(value, dict):
        return {key: _restore(item, mapping) for key, item in value.items()}
    return value


class MapFields:
    def __init__(self, meter: AnswerAsk, model: FieldModel | None) -> None:
        self._meter = meter
        self._model = model

    def answer(self, command: MapCommand) -> FieldMapAnswer:
        if self._model is None:
            raise ModelUnavailable("Sin modelo para leer el documento")
        model = self._model
        started = self._meter.now()
        masked, _ = _mask_all(self._meter, document_texts(command))
        document = compose_field_document(command, masked)
        trace = AskTrace(
            client_id=command.client_id,
            request="map_fields",
            page_text=document,
            outcome="ok",
            latency_seconds=0.0,
            pages_sent=[page.page for page in command.pages],
        )
        try:
            reply = self._meter.metered(
                command.client_id,
                command.ip,
                trace,
                lambda: (
                    model.map_fields(document, command.images, language=command.language)
                    if command.language
                    else model.map_fields(document, command.images)
                ),
            )
            trace.model = reply.model
            trace.model_tool_calls = reply.tool_calls
            field_map, dropped = clean_field_map(
                _tool_input(reply, "map_fields"), command.spot_ids
            )
            trace.events.extend({"guard": "output", **item} for item in dropped)
            trace.valid_tool_calls = [{"name": "map_fields", "input": field_map}]
        except Exception:
            if trace.outcome == "ok":
                trace.outcome = "error"
            self._meter.finish(trace, started)
            raise
        trace_id = self._meter.finish(trace, started)
        # La traza guarda el mapa enmascarado; las preguntas ya no llevan marcadores.
        return FieldMapAnswer(field_map, reply.model or None, trace_id)


class AnswerFields:
    def __init__(self, meter: AnswerAsk, model: FieldModel | None) -> None:
        self._meter = meter
        self._model = model

    def answer(self, command: AnswerCommand) -> FieldValuesAnswer:
        if self._model is None:
            raise ModelUnavailable("Sin modelo para leer la respuesta")
        model = self._model
        started = self._meter.now()
        (masked_answer,), mapping = _mask_all(self._meter, [command.answer])
        request = compose_answer_request(command, masked_answer)
        trace = AskTrace(
            client_id=command.client_id,
            request="answer_fields",
            page_text=request,
            outcome="ok",
            latency_seconds=0.0,
        )
        try:
            reply = self._meter.metered(
                command.client_id,
                command.ip,
                trace,
                lambda: model.answer_fields(request),
            )
            trace.model = reply.model
            trace.model_tool_calls = reply.tool_calls
            # Los marcadores vuelven a su valor solo aquí: lo escribió la propia persona.
            raw = _restore(_tool_input(reply, "answer_fields"), mapping)
            values, dropped = clean_values(
                raw, {f.id: f.field for f in command.fields}
            )
            trace.events.extend({"guard": "output", **item} for item in dropped)
            trace.valid_tool_calls = [
                {"name": "answer_fields", "input": {"count": len(values)}}
            ]
        except Exception:
            if trace.outcome == "ok":
                trace.outcome = "error"
            self._meter.finish(trace, started)
            raise
        trace_id = self._meter.finish(trace, started)
        return FieldValuesAnswer(values, reply.model or None, trace_id)
