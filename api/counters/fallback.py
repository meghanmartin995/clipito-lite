"""Postgres con caída a memoria: si la base no responde, la petición se atiende y cuenta en memoria."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable, Sequence
from typing import Any

from api.counters.memory import MemoryCounters
from api.counters.port import CountersUnavailable, Item

logger = logging.getLogger(__name__)

# Tras un fallo, la base no se vuelve a probar hasta pasado este tiempo: cada intento puede tardar
# lo que tarda en fallar la conexión, y la petición no debe esperarlo cada vez.
PAUSE_SECONDS = 60.0


class FallbackCounters:
    def __init__(
        self,
        primary: Any,
        fallback: MemoryCounters | None = None,
        clock: Callable[[], float] = time.monotonic,
        pause: float = PAUSE_SECONDS,
    ) -> None:
        self._primary = primary
        self._fallback = fallback if fallback is not None else MemoryCounters()
        self._clock = clock
        self._pause = pause
        self._lock = threading.Lock()
        self._paused_until = float("-inf")

    @property
    def kind(self) -> str:
        """`postgres` mientras la base responde; `memory` durante la pausa tras un fallo."""
        with self._lock:
            return "memory" if self._clock() < self._paused_until else self._primary.kind

    def read(self, period: str, items: Sequence[Item]) -> list[float]:
        return self._call("read", period, items)

    def add(self, period: str, items: Sequence[Item], amount: float = 1) -> None:
        self._call("add", period, items, amount)

    def add_if_below(
        self, period: str, items: Sequence[Item], limits: Sequence[float]
    ) -> bool:
        return self._call("add_if_below", period, items, limits)

    def forget_before(self, day: str) -> None:
        self._call("forget_before", day)

    def ping(self) -> bool:
        """Prueba la base aunque esté en pausa; si responde, la pausa termina."""
        ok = self._primary.ping()
        if ok:
            with self._lock:
                self._paused_until = float("-inf")
        return ok

    def _call(self, name: str, *args: Any) -> Any:
        with self._lock:
            paused = self._clock() < self._paused_until
        if not paused:
            try:
                return getattr(self._primary, name)(*args)
            except CountersUnavailable:
                with self._lock:
                    self._paused_until = self._clock() + self._pause
                # Sin el error ni los argumentos: llevan ámbitos y claves de la petición.
                logger.warning(
                    "Los contadores no llegan a la base: cuentan en memoria %d s", self._pause
                )
        return getattr(self._fallback, name)(*args)
