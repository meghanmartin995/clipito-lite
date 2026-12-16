"""Caso de uso del estado de revocación y los puertos que necesita."""

from __future__ import annotations

import logging
from datetime import date
from typing import Protocol

from api.cert_status.domain import (
    CertStatus,
    CertStatusCommand,
    CertStatusError,
    DailyLimits,
    UsageRepository,
    allows,
    limit_reached,
)

__all__ = [
    "CertStatus",
    "CertStatusCommand",
    "CertStatusError",
    "CheckCertStatus",
    "Clock",
    "RevocationChecker",
]

logger = logging.getLogger(__name__)


class RevocationChecker(Protocol):
    def check(self, leaf: bytes, issuer: bytes | None) -> CertStatus:
        """Pregunta al OCSP (o a la CRL) del emisor. `unknown` si no responde.

        Sin `issuer`, lo descarga de la AIA (caIssuers) del certificado.

        Lanza `CertStatusError` de validación si los bytes no son certificados.
        """
        ...


class Clock(Protocol):
    def today(self) -> date: ...


class CheckCertStatus:
    def __init__(
        self,
        checker: RevocationChecker,
        usage: UsageRepository,
        clock: Clock,
        limits: DailyLimits | None = None,
    ) -> None:
        self._checker = checker
        self._usage = usage
        self._clock = clock
        self._limits = limits if limits is not None else DailyLimits()

    def check(self, command: CertStatusCommand) -> CertStatus:
        day = self._clock.today()
        usage = self._usage.find(day, command.client_id, command.ip)
        if not allows(usage, self._limits):
            raise limit_reached()
        # Se apunta antes de preguntar al emisor y no se devuelve: las comprobaciones en curso
        # también cuentan, aunque acaben en error o se agote el plazo.
        self._usage.record(day, command.client_id, command.ip)
        result = self._checker.check(command.leaf, command.issuer)
        # Solo el emisor y el estado: nunca el certificado ni a quién pertenece.
        logger.info("cert-status %s: %s", _printable(result.issuer_name), result.status)
        return result


def _printable(text: str, limit: int = 200) -> str:
    """El CN del emisor lo escribe quien hizo el certificado: sin saltos de línea ni controles."""
    escaped = "".join(
        c if c.isprintable() else c.encode("unicode_escape").decode("ascii")
        for c in text[:limit]
    )
    return escaped + ("…" if len(text) > limit else "")
