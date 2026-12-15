"""Contadores diarios en memoria; un reinicio los pone a cero."""

from __future__ import annotations

import threading
from collections import Counter
from datetime import date

from api.ask.domain import DailyUsage


class MemoryUsage:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._day: date | None = None
        self._clients: Counter[str] = Counter()
        self._ips: Counter[str] = Counter()
        self._client_questions: Counter[str] = Counter()
        self._ip_questions: Counter[str] = Counter()
        self._app = 0

    def _roll(self, day: date) -> None:
        if self._day != day:
            self._day = day
            self._clients.clear()
            self._ips.clear()
            self._client_questions.clear()
            self._ip_questions.clear()
            self._app = 0

    def find(self, day: date, client_id: str, ip: str) -> DailyUsage:
        with self._lock:
            self._roll(day)
            return DailyUsage(
                self._clients[client_id],
                self._ips[ip],
                self._app,
                self._client_questions[client_id],
                self._ip_questions[ip],
            )

    def record(self, day: date, client_id: str, ip: str) -> None:
        with self._lock:
            self._roll(day)
            self._clients[client_id] += 1
            self._ips[ip] += 1
            self._app += 1

    def record_question(self, day: date, client_id: str, ip: str) -> None:
        with self._lock:
            self._roll(day)
            self._client_questions[client_id] += 1
            self._ip_questions[ip] += 1
            self._app += 1
