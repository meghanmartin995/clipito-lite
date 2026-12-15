"""Almacén de producción sin `DATABASE_URL`: no guarda nada y avisa de que falta la configuración."""

from __future__ import annotations

from datetime import datetime

from api.sign_requests.application import SignNotConfigured
from api.sign_requests.domain import SignRequest

_MESSAGE = "El envío de documentos a firmar no está configurado"


class NotConfiguredStore:
    def add(self, request: SignRequest) -> None:
        raise SignNotConfigured(_MESSAGE)

    def find_by_signer(self, signer_hash: str) -> SignRequest | None:
        raise SignNotConfigured(_MESSAGE)

    def find_by_sender(self, sender_hash: str) -> SignRequest | None:
        raise SignNotConfigured(_MESSAGE)

    def replace(self, request: SignRequest) -> bool:
        raise SignNotConfigured(_MESSAGE)

    def remove(self, sender_hash: str) -> bool:
        raise SignNotConfigured(_MESSAGE)

    def remove_gone(self, now: datetime) -> int:
        raise SignNotConfigured(_MESSAGE)

    def remove_by_client(self, client_hash: str) -> int:
        raise SignNotConfigured(_MESSAGE)
