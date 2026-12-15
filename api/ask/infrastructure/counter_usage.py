"""Contadores diarios y gasto del mes de la caja sobre `api.counters`: siguen tras reiniciar si hay base."""

from __future__ import annotations

from datetime import date

from api.ask.domain import DailyUsage, MonthlySpend
from api.counters import Counters

APP_KEY = "app"


class CounterUsage:
    """`UsageRepository` sobre los contadores compartidos. `prefix` separa la clave del servidor de la propia."""

    def __init__(self, counters: Counters, prefix: str = "ask") -> None:
        self._counters = counters
        self._prefix = prefix

    def _items(self, client_id: str, ip: str) -> list[tuple[str, str]]:
        p = self._prefix
        return [
            (f"{p}.client", client_id),
            (f"{p}.ip", ip),
            (f"{p}.app", APP_KEY),
            (f"{p}.client_questions", client_id),
            (f"{p}.ip_questions", ip),
        ]

    def find(self, day: date, client_id: str, ip: str) -> DailyUsage:
        values = self._counters.read(day.isoformat(), self._items(client_id, ip))
        client, by_ip, app, client_questions, ip_questions = (int(v) for v in values)
        return DailyUsage(client, by_ip, app, client_questions, ip_questions)

    def record(self, day: date, client_id: str, ip: str) -> None:
        self._counters.add(day.isoformat(), self._items(client_id, ip)[:3])

    def record_question(self, day: date, client_id: str, ip: str) -> None:
        _, _, app, client_questions, ip_questions = self._items(client_id, ip)
        self._counters.add(day.isoformat(), [client_questions, ip_questions, app])


class CounterSpend:
    """`SpendRepository` sobre los contadores compartidos: el gasto en dólares y si se agotó, por mes."""

    SPENT = ("spend.usd", APP_KEY)
    EXHAUSTED = ("spend.exhausted", APP_KEY)

    def __init__(self, counters: Counters) -> None:
        self._counters = counters

    @staticmethod
    def _period(month: date) -> str:
        return month.strftime("%Y-%m")

    def find(self, month: date) -> MonthlySpend:
        spent, exhausted = self._counters.read(self._period(month), [self.SPENT, self.EXHAUSTED])
        return MonthlySpend(spent, exhausted > 0)

    def record(self, month: date, cost: float) -> None:
        if cost > 0:
            self._counters.add(self._period(month), [self.SPENT], cost)

    def mark_exhausted(self, month: date) -> None:
        self._counters.add(self._period(month), [self.EXHAUSTED])
