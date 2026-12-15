"""Cifrado en reposo con Fernet (`cryptography`), con la clave derivada de `SIGN_STORE_KEY`."""

from __future__ import annotations

import base64
import secrets

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from api.sign_requests.application import SignStoreUnavailable

# Fijos del módulo: la misma cadena da siempre la misma clave Fernet.
_SALT = b"clipito-lite/sign-requests/v1"
_INFO = b"fernet-key"


def derive_fernet_key(secret: str) -> bytes:
    """HKDF-SHA256 a 32 bytes en `urlsafe_b64encode`: vale cualquier cadena no vacía.

    Render genera `SIGN_STORE_KEY` en base64 estándar (con `+`, `/` y `=`), que no es una
    clave Fernet; la derivación evita pedir un formato. Una cadena vacía se rechaza.
    """
    material = secret.encode("utf-8")
    if not material:
        raise ValueError("La clave de cifrado está vacía")
    derived = HKDF(algorithm=hashes.SHA256(), length=32, salt=_SALT, info=_INFO).derive(material)
    return base64.urlsafe_b64encode(derived)


class FernetCipher:
    def __init__(self, secret: str) -> None:
        """`secret` es cualquier cadena no vacía; si está vacía, lanza `ValueError`."""
        self._fernet = Fernet(derive_fernet_key(secret))

    @staticmethod
    def generate_key() -> str:
        """Una cadena secreta nueva para `FernetCipher` (memoria y tests)."""
        return secrets.token_urlsafe(32)

    def seal(self, content: bytes) -> bytes:
        return self._fernet.encrypt(content)

    def open(self, sealed: bytes) -> bytes:
        try:
            return self._fernet.decrypt(sealed)
        except InvalidToken as error:
            raise SignStoreUnavailable("No se pudo abrir lo guardado") from error
