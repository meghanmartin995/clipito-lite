"""Gasto mensual en memoria; un reinicio lo pone a cero."""

from __future__ import annotations

import threading
from datetime import date

from api.ask.domain import MonthlySpend


class MemorySpend:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._month: date | None = None
        self._spent = 0.0

    def _roll(self, month: date) -> None:
        if self._month != month:
            self._month = month
            self._spent = 0.0

    def find(self, month: date) -> MonthlySpend:
        with self._lock:
            self._roll(month)
            return MonthlySpend(self._spent)

    def record(self, month: date, cost: float) -> None:
        with self._lock:
            self._roll(month)
            self._spent += cost
