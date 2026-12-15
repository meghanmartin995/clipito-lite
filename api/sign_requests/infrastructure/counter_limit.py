"""Límite diario de creaciones por id de cliente y por IP sobre `api.counters`: sigue tras reiniciar si hay base."""

from __future__ import annotations

from datetime import date

from api.counters import Counters


class CounterCreationLimit:
    def __init__(self, counters: Counters, limit: int) -> None:
        self._counters = counters
        self._limit = limit

    def allow(self, day: date, client_hash: str, ip: str) -> bool:
        return self._counters.add_if_below(
            day.isoformat(),
            [("sign.client", client_hash), ("sign.ip", ip)],
            [self._limit, self._limit],
        )
