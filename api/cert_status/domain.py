"""Reglas del estado de revocación: el comando, el resultado, el límite diario y los errores."""

from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal, Protocol

MAX_CERTIFICATE_BYTES = 8 * 1024
DAILY_LIMIT_PER_CLIENT = 50
DAILY_LIMIT_PER_IP = 50

INVALID_MESSAGE = "Los certificados no son DER en base64"
LIMIT_MESSAGE = "Límite de hoy alcanzado"

Status = Literal["good", "revoked", "unknown"]


class CertStatusError(Exception):
    """Error de negocio del módulo, con `code` y `kind` estables."""

    def __init__(self, code: str, kind: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.kind = kind
        self.message = message


def invalid_certificate() -> CertStatusError:
    return CertStatusError("INVALID_CERTIFICATE", "VALIDATION", INVALID_MESSAGE)


def limit_reached() -> CertStatusError:
    return CertStatusError("LIMIT_REACHED", "RATE_LIMITED", LIMIT_MESSAGE)


def _der(value: object) -> bytes:
    if not isinstance(value, str) or not value:
        raise invalid_certificate()
    if len(value) > (MAX_CERTIFICATE_BYTES * 4) // 3 + 4:
        raise invalid_certificate()
    try:
        der = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as error:
        raise invalid_certificate() from error
    # Un certificado DER empieza por una SEQUENCE (0x30).
    if not der or len(der) > MAX_CERTIFICATE_BYTES or der[0] != 0x30:
        raise invalid_certificate()
    return der


@dataclass(frozen=True)
class CertStatusCommand:
    """El certificado (`leaf`) y el de su emisor (`issuer`), en DER. Solo certificados públicos.

    Sin `issuer` (un .p12 que no trae la cadena), se descarga el de la AIA del certificado.
    """

    leaf: bytes
    issuer: bytes | None
    client_id: str
    ip: str

    @classmethod
    def create(
        cls, leaf: object, issuer: object, client_id: str, ip: str
    ) -> CertStatusCommand:
        return cls(_der(leaf), None if issuer is None else _der(issuer), client_id, ip)


@dataclass(frozen=True)
class CertStatus:
    """Lo que dijo el emisor. `revoked_at` y `reason` solo cuando está revocado."""

    status: Status
    not_after: datetime
    issuer_name: str
    revoked_at: datetime | None = None
    reason: str | None = None


@dataclass(frozen=True)
class DailyUsage:
    """Comprobaciones contadas hoy para una persona y una IP."""

    client: int
    ip: int


@dataclass(frozen=True)
class DailyLimits:
    client: int = DAILY_LIMIT_PER_CLIENT
    ip: int = DAILY_LIMIT_PER_IP


def allows(usage: DailyUsage, limits: DailyLimits) -> bool:
    return usage.client < limits.client and usage.ip < limits.ip


class UsageRepository(Protocol):
    def find(self, day: date, client_id: str, ip: str) -> DailyUsage: ...

    def record(self, day: date, client_id: str, ip: str) -> None: ...
