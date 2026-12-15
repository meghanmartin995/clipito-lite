"""Cifrado en reposo con Fernet (`cryptography`)."""

from __future__ import annotations

from cryptography.fernet import Fernet, InvalidToken

from api.sign_requests.application import SignStoreUnavailable


class FernetCipher:
    def __init__(self, key: str) -> None:
        """`key` es una clave Fernet en base64 url-safe; si no vale, lanza `ValueError`."""
        self._fernet = Fernet(key.encode("ascii"))

    @staticmethod
    def generate_key() -> str:
        return Fernet.generate_key().decode("ascii")

    def seal(self, content: bytes) -> bytes:
        return self._fernet.encrypt(content)

    def open(self, sealed: bytes) -> bytes:
        try:
            return self._fernet.decrypt(sealed)
        except InvalidToken as error:
            raise SignStoreUnavailable("No se pudo abrir lo guardado") from error
