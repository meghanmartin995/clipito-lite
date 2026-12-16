"""Comprobaciones del día sobre `api.counters`: siguen tras reiniciar si hay base. Solo guardan números."""

from __future__ import annotations

from datetime import date

from api.cert_status.domain import DailyUsage
from api.counters import Counters


class CounterUsage:
    def __init__(self, counters: Counters) -> None:
        self._counters = counters

    @staticmethod
    def _items(client_id: str, ip: str) -> list[tuple[str, str]]:
        return [("cert_status.client", client_id), ("cert_status.ip", ip)]

    def find(self, day: date, client_id: str, ip: str) -> DailyUsage:
        client, by_ip = self._counters.read(day.isoformat(), self._items(client_id, ip))
        return DailyUsage(int(client), int(by_ip))

    def record(self, day: date, client_id: str, ip: str) -> None:
        self._counters.add(day.isoformat(), self._items(client_id, ip))
