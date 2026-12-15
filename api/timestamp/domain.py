"""Reglas del sello de tiempo: formato de la huella, límite diario, comando y errores."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Protocol

DIGEST_HEX_LENGTH = 64
DIGEST_BYTES = DIGEST_HEX_LENGTH // 2
DAILY_LIMIT_PER_CLIENT = 50
DAILY_LIMIT_PER_IP = 50

_HEX_DIGITS = frozenset("0123456789abcdefABCDEF")

INVALID_HASH_MESSAGE = "La huella no es un SHA-256 en hexadecimal"
LIMIT_MESSAGE = "Límite de hoy alcanzado"


class TimestampError(Exception):
    """Error de negocio del módulo, con `code` y `kind` estables."""

    def __init__(self, code: str, kind: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.kind = kind
        self.message = message


def invalid_hash() -> TimestampError:
    return TimestampError("INVALID_HASH", "VALIDATION", INVALID_HASH_MESSAGE)


def limit_reached() -> TimestampError:
    return TimestampError("LIMIT_REACHED", "RATE_LIMITED", LIMIT_MESSAGE)


@dataclass(frozen=True)
class TimestampCommand:
    digest: bytes
    client_id: str
    ip: str

    @classmethod
    def create(cls, hash_hex: object, client_id: str, ip: str) -> TimestampCommand:
        if (
            not isinstance(hash_hex, str)
            or len(hash_hex) != DIGEST_HEX_LENGTH
            or not set(hash_hex) <= _HEX_DIGITS
        ):
            raise invalid_hash()
        return cls(bytes.fromhex(hash_hex), client_id, ip)


@dataclass(frozen=True)
class DailyUsage:
    """Sellos contados hoy para una persona y una IP."""

    client: int
    ip: int


@dataclass(frozen=True)
class DailyLimits:
    """Sellos diarios permitidos por persona y por IP."""

    client: int = DAILY_LIMIT_PER_CLIENT
    ip: int = DAILY_LIMIT_PER_IP


def allows(usage: DailyUsage, limits: DailyLimits) -> bool:
    """Dice si todavía caben más sellos hoy."""
    return usage.client < limits.client and usage.ip < limits.ip


class UsageRepository(Protocol):
    def find(self, day: date, client_id: str, ip: str) -> DailyUsage: ...

    def record(self, day: date, client_id: str, ip: str) -> None: ...
