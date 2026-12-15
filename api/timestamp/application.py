"""Caso de uso del sello de tiempo y los puertos que necesita."""

from __future__ import annotations

from datetime import date
from typing import Protocol

from api.timestamp.domain import (
    DailyLimits,
    TimestampCommand,
    TimestampError,
    UsageRepository,
    allows,
    limit_reached,
)

__all__ = [
    "Clock",
    "TimestampAuthority",
    "TimestampCommand",
    "TimestampError",
    "TimestampHash",
    "TimestampUnavailable",
]


class TimestampUnavailable(Exception):
    """La autoridad no responde o responde algo que no es válido."""


class TimestampAuthority(Protocol):
    def timestamp(self, digest: bytes) -> bytes:
        """Devuelve el `TimeStampToken` DER de la huella."""
        ...


class Clock(Protocol):
    def today(self) -> date: ...


class TimestampHash:
    def __init__(
        self,
        authority: TimestampAuthority,
        usage: UsageRepository,
        clock: Clock,
        limits: DailyLimits | None = None,
    ) -> None:
        self._authority = authority
        self._usage = usage
        self._clock = clock
        self._limits = limits if limits is not None else DailyLimits()

    def timestamp(self, command: TimestampCommand) -> bytes:
        day = self._clock.today()
        usage = self._usage.find(day, command.client_id, command.ip)
        if not allows(usage, self._limits):
            raise limit_reached()
        token = self._authority.timestamp(command.digest)
        self._usage.record(day, command.client_id, command.ip)
        return token
