"""Almacén en memoria de los códigos para firmar, para tests y desarrollo; un reinicio lo vacía."""

from __future__ import annotations

import threading
from dataclasses import replace
from datetime import datetime

from api.sign_requests.codes import CodeCheck


class MemoryCodeStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._by_signer: dict[str, CodeCheck] = {}

    def add(self, check: CodeCheck) -> bool:
        with self._lock:
            if check.signer_hash in self._by_signer:
                return False
            self._by_signer[check.signer_hash] = check
            return True

    def find(self, signer_hash: str) -> CodeCheck | None:
        with self._lock:
            return self._by_signer.get(signer_hash)

    def save(self, check: CodeCheck) -> None:
        with self._lock:
            if check.signer_hash in self._by_signer:
                self._by_signer[check.signer_hash] = check

    def count_attempt(self, signer_hash: str) -> int:
        with self._lock:
            check = self._by_signer.get(signer_hash)
            if check is None:
                return 0
            counted = replace(check, attempts=check.attempts + 1)
            self._by_signer[signer_hash] = counted
            return counted.attempts

    def remove_gone(self, now: datetime) -> int:
        with self._lock:
            return self._drop(lambda check: check.is_gone(now))

    def remove_by_client(self, client_hash: str) -> int:
        with self._lock:
            return self._drop(lambda check: check.client_hash == client_hash)

    def _drop(self, matches) -> int:
        doomed = [key for key, check in self._by_signer.items() if matches(check)]
        for key in doomed:
            del self._by_signer[key]
        return len(doomed)
