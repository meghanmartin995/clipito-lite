"""Modelo simulado del puerto `ActionModel`: responde siempre lo mismo y sin red.

Solo sirve para la prueba de carga (`ASK_MODEL=fake`): mide la API sin el tiempo del modelo.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from api.ask.application import ModelReply, TranslationReply
from api.ask.infrastructure.prompts import PROMPT_VERSION

MODEL = "fake"
FAKE_TOOL_CALLS: list[dict[str, Any]] = [
    {"name": "fill", "input": {}},
    {"name": "sign", "input": {}},
]


class FakeModel:
    def __init__(self, prompt_version: str = PROMPT_VERSION) -> None:
        self._prompt_version = prompt_version

    @property
    def prompt_version(self) -> str:
        return self._prompt_version

    def plan(
        self,
        request: str,
        page_text: str,
        page_count: int,
        has_signature: bool | None = None,
        extra_text: str = "",
        items: Sequence[Any] | None = None,
        history: Sequence[Any] = (),
        history_summary: str = "",
        on_event: Any = None,
        language: str = "",
    ) -> ModelReply:
        # Sin streaming: los avances no se envían y la respuesta llega entera al final.
        # Una copia nueva en cada llamada: nadie muta la constante.
        return ModelReply(
            tool_calls=[
                {"name": call["name"], "input": dict(call["input"])}
                for call in FAKE_TOOL_CALLS
            ],
            input_tokens=0,
            output_tokens=0,
            cost=0.0,
            model=MODEL,
            prompt_version=self._prompt_version,
        )

    def translate(self, text: str, language: str) -> TranslationReply:
        return TranslationReply(text=text, model=MODEL)
