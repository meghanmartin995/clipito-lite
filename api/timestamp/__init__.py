"""Sello de tiempo: pide a una autoridad RFC 3161 el sello de una huella SHA-256."""

from api.timestamp.application import SealedDigest, TimestampUnavailable
from api.timestamp.wiring import get_seal_digest

__all__ = ["SealedDigest", "TimestampUnavailable", "seal_digest"]


def seal_digest(digest: bytes) -> SealedDigest:
    """Sella la huella con la autoridad de `TIMESTAMP_URL`, sin gastar el cupo diario.

    Lanza `TimestampUnavailable` si la autoridad no responde o responde algo inválido.
    """
    return get_seal_digest().seal(digest)
