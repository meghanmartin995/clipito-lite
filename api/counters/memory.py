"""Contadores en memoria: local, tests y caída cuando la base no responde. Un reinicio los pone a cero."""

from __future__ import annotations

import threading
from collections.abc import Sequence

from api.counters.port import Item, is_daily


class MemoryCounters:
    kind = "memory"

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._values: dict[tuple[str, str, str], float] = {}
        self._day: str | None = None

    def read(self, period: str, items: Sequence[Item]) -> list[float]:
        with self._lock:
            self._forget_old_days(period)
            return [self._values.get((scope, period, key), 0.0) for scope, key in items]

    def add(self, period: str, items: Sequence[Item], amount: float = 1) -> None:
        with self._lock:
            self._forget_old_days(period)
            for scope, key in items:
                name = (scope, period, key)
                self._values[name] = max(0.0, self._values.get(name, 0.0) + amount)

    def add_if_below(
        self, period: str, items: Sequence[Item], limits: Sequence[float]
    ) -> bool:
        with self._lock:
            self._forget_old_days(period)
            names = [(scope, period, key) for scope, key in items]
            if any(self._values.get(name, 0.0) >= limit for name, limit in zip(names, limits, strict=True)):
                return False
            for name in names:
                self._values[name] = self._values.get(name, 0.0) + 1
            return True

    def forget_before(self, day: str) -> None:
        with self._lock:
            self._forget_old_days(day)

    def _forget_old_days(self, period: str) -> None:
        """Con el primer periodo diario nuevo, borra los de días anteriores, como hacía cada contador."""
        if not is_daily(period) or period == self._day:
            return
        if self._day is None or period > self._day:
            self._day = period
            self._values = {
                name: value
                for name, value in self._values.items()
                if not is_daily(name[1]) or name[1] >= period
            }
