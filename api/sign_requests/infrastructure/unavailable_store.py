"""Almacén que no guarda nada: se usa cuando falta o no vale la clave de cifrado."""

from __future__ import annotations

from datetime import datetime

from api.sign_requests.application import SignStoreUnavailable
from api.sign_requests.domain import SignRequest

_MESSAGE = "El almacén de envíos no está disponible"


class UnavailableStore:
    def add(self, request: SignRequest) -> None:
        raise SignStoreUnavailable(_MESSAGE)

    def find_by_signer(self, signer_hash: str) -> SignRequest | None:
        raise SignStoreUnavailable(_MESSAGE)

    def find_by_sender(self, sender_hash: str) -> SignRequest | None:
        raise SignStoreUnavailable(_MESSAGE)

    def replace(self, request: SignRequest) -> bool:
        raise SignStoreUnavailable(_MESSAGE)

    def remove(self, sender_hash: str) -> bool:
        raise SignStoreUnavailable(_MESSAGE)

    def remove_gone(self, now: datetime) -> int:
        raise SignStoreUnavailable(_MESSAGE)

    def remove_by_client(self, client_hash: str) -> int:
        raise SignStoreUnavailable(_MESSAGE)
