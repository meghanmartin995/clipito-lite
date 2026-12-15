"""Puerto de los contadores compartidos: un valor por ámbito, periodo y clave."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

# (ámbito, clave): `("ask.ip", "203.0.113.7")`. El periodo va aparte: `AAAA-MM-DD` o `AAAA-MM`.
Item = tuple[str, str]

DAILY_PERIOD_LENGTH = len("AAAA-MM-DD")


class CountersUnavailable(Exception):
    """La base de los contadores no responde."""


def is_daily(period: str) -> bool:
    return len(period) == DAILY_PERIOD_LENGTH


class Counters(Protocol):
    @property
    def kind(self) -> str:
        """`postgres` o `memory`: dónde se guardan."""
        ...

    def read(self, period: str, items: Sequence[Item]) -> list[float]:
        """El valor de cada elemento en ese periodo, 0 si no hay."""
        ...

    def add(self, period: str, items: Sequence[Item], amount: float = 1) -> None:
        """Suma `amount` a cada elemento; con un `amount` negativo, nunca baja de 0."""
        ...

    def add_if_below(
        self, period: str, items: Sequence[Item], limits: Sequence[float]
    ) -> bool:
        """Suma 1 a todos si cada uno está por debajo de su límite, en una sola operación."""
        ...

    def forget_before(self, day: str) -> None:
        """Borra los periodos diarios anteriores a `day` (`AAAA-MM-DD`); los del mes se quedan."""
        ...
