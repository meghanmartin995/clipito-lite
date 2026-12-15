"""Almacén en memoria para tests y desarrollo; un reinicio lo vacía."""

from __future__ import annotations

import threading
from datetime import datetime

from api.sign_requests.domain import SignRequest


class MemoryStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._by_signer: dict[str, SignRequest] = {}

    def add(self, request: SignRequest) -> None:
        with self._lock:
            self._by_signer[request.signer_hash] = request

    def find_by_signer(self, signer_hash: str) -> SignRequest | None:
        with self._lock:
            return self._by_signer.get(signer_hash)

    def find_by_sender(self, sender_hash: str) -> SignRequest | None:
        with self._lock:
            for request in self._by_signer.values():
                if request.sender_hash == sender_hash:
                    return request
            return None

    def replace(self, request: SignRequest) -> bool:
        with self._lock:
            stored = self._by_signer.get(request.signer_hash)
            if stored is None or not stored.is_waiting():
                return False
            self._by_signer[request.signer_hash] = request
            return True

    def remove(self, sender_hash: str) -> bool:
        with self._lock:
            return self._drop(lambda request: request.sender_hash == sender_hash) > 0

    def remove_gone(self, now: datetime) -> int:
        with self._lock:
            return self._drop(lambda request: request.is_gone(now))

    def remove_by_client(self, client_hash: str) -> int:
        with self._lock:
            return self._drop(lambda request: request.client_hash == client_hash)

    def _drop(self, matches) -> int:
        doomed = [key for key, request in self._by_signer.items() if matches(request)]
        for key in doomed:
            del self._by_signer[key]
        return len(doomed)
