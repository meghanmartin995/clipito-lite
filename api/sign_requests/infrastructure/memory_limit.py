"""Límite diario de creaciones por id de cliente y por IP, en memoria."""

from __future__ import annotations

import threading
from collections import Counter
from datetime import date


class MemoryCreationLimit:
    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._lock = threading.Lock()
        self._day: date | None = None
        self._clients: Counter[str] = Counter()
        self._ips: Counter[str] = Counter()

    def allow(self, day: date, client_hash: str, ip: str) -> bool:
        with self._lock:
            if self._day != day:
                self._day = day
                self._clients.clear()
                self._ips.clear()
            if self._clients[client_hash] >= self._limit or self._ips[ip] >= self._limit:
                return False
            self._clients[client_hash] += 1
            self._ips[ip] += 1
            return True
