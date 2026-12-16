"""Adaptador de los guardrails de `api/guards` al puerto `Guards`.

`pii` (Presidio y spaCy) se carga la primera vez que hace falta, bajo un lock: la API arranca sin
cargarlo y, si la precarga de producción ya ha empezado, la primera petición la espera en vez de
repetirla.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Sequence
from types import ModuleType

from api.guards import output, topic

# Un correo que Presidio reconoce: enmascararlo construye el motor y carga el modelo de spaCy.
_WARM_TEXT = "Escribe a ana@example.com"


class _LazyPii:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._module: ModuleType | None = None

    def load(self) -> ModuleType:
        if self._module is None:
            with self._lock:
                if self._module is None:
                    from api.guards import pii

                    pii.mask(_WARM_TEXT)
                    self._module = pii
        return self._module


_pii = _LazyPii()


def load_pii() -> ModuleType:
    """El módulo `pii` con su motor ya construido; la carga se hace una sola vez."""
    return _pii.load()


class GuardsAdapter:
    def __init__(self, on_doubtful: Callable[[dict], None] | None = None) -> None:
        # Recibe el veredicto de una petición que las reglas del filtro de tema no deciden.
        self._on_doubtful = on_doubtful

    def mask(self, text: str) -> tuple[str, dict[str, str]]:
        return load_pii().mask(text)

    def check(self, request: str, history: Sequence[tuple[str, str]] = ()) -> dict:
        verdict = topic.check(request, history)
        if (
            self._on_doubtful is not None
            and request.strip()
            and verdict.get("source") != "history"
            and topic.check_rules(request) is None
        ):
            self._on_doubtful(verdict)
        return verdict

    def validate(
        self, tool_calls: list, page_count: int
    ) -> tuple[list[dict], list[dict]]:
        return output.validate(tool_calls, page_count)

    def check_answer(self, request: str, text: str, document: str) -> str | None:
        return output.check_answer(request, text, document)

    def check_quotes(
        self, request: str, evidence: list[dict] | None, document: str
    ) -> tuple[str | None, list[dict]]:
        return output.check_quotes(request, evidence, document)
