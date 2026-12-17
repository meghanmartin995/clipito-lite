"""Caso de uso: los datos de una persona en las imágenes que adjunta en el chat de Rellenar.

Usa los frenos de la caja (`AnswerAsk.metered`): cuenta como una petición de IA, pasa por el
presupuesto, la pausa y los límites del día por id y por IP. La imagen no se puede enmascarar,
así que no entra en la traza: la traza solo dice cuántas imágenes y qué datos se encontraron,
nunca sus valores.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

from api.ask.application import AnswerAsk, AskTrace, ModelReply, ModelUnavailable
from api.ask.details_domain import ReadCommand, clean_details
from api.ask.fields_domain import FieldImage


class DetailsModel(Protocol):
    def read_details(self, images: Sequence[FieldImage]) -> ModelReply: ...


@dataclass(frozen=True)
class DetailsAnswer:
    details: dict[str, str]
    text: str
    model: str | None
    trace_id: str | None


def _tool_input(reply: ModelReply) -> object:
    for call in reply.tool_calls:
        if call.get("name") == "read_details":
            return call.get("input")
    return None


class ReadDetails:
    def __init__(self, meter: AnswerAsk, model: DetailsModel | None) -> None:
        self._meter = meter
        self._model = model

    def answer(self, command: ReadCommand) -> DetailsAnswer:
        if self._model is None:
            raise ModelUnavailable("Sin modelo para leer la imagen")
        model = self._model
        started = self._meter.now()
        trace = AskTrace(
            client_id=command.client_id,
            request="read_details",
            page_text=f"[{len(command.images)} imagen(es) adjunta(s), no se guardan]",
            outcome="ok",
            latency_seconds=0.0,
        )
        try:
            reply = self._meter.metered(
                command.client_id,
                command.ip,
                trace,
                lambda: model.read_details(command.images),
            )
            trace.model = reply.model
            details, text = clean_details(_tool_input(reply))
            # Solo qué datos se leyeron: los valores son datos personales sin enmascarar.
            trace.valid_tool_calls = [
                {
                    "name": "read_details",
                    "input": {"found": sorted(details), "text_chars": len(text)},
                }
            ]
        except Exception:
            if trace.outcome == "ok":
                trace.outcome = "error"
            self._meter.finish(trace, started)
            raise
        trace_id = self._meter.finish(trace, started)
        return DetailsAnswer(details, text, reply.model or None, trace_id)
