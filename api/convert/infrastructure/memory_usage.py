"""Contadores diarios en memoria; un reinicio los pone a cero. Solo guardan números."""

from __future__ import annotations

import threading
from collections import Counter
from datetime import date

from api.convert.domain import DailyLimits, DailyUsage, allows


class MemoryUsage:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._day: date | None = None
        self._clients: Counter[str] = Counter()
        self._ips: Counter[str] = Counter()

    def _roll(self, day: date) -> None:
        if self._day != day:
            self._day = day
            self._clients.clear()
            self._ips.clear()

    def find(self, day: date, client_id: str, ip: str) -> DailyUsage:
        with self._lock:
            self._roll(day)
            return DailyUsage(self._clients[client_id], self._ips[ip])

    def try_acquire(
        self, day: date, client_id: str, ip: str, limits: DailyLimits
    ) -> bool:
        with self._lock:
            self._roll(day)
            usage = DailyUsage(self._clients[client_id], self._ips[ip])
            if not allows(usage, limits):
                return False
            self._clients[client_id] += 1
            self._ips[ip] += 1
            return True

    def release(self, day: date, client_id: str, ip: str) -> None:
        with self._lock:
            if self._day != day:
                return
            if self._clients[client_id] > 0:
                self._clients[client_id] -= 1
            if self._ips[ip] > 0:
                self._ips[ip] -= 1
