"""Caso de uso del sello de tiempo y los puertos que necesita."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol

from api.timestamp.domain import (
    DIGEST_BYTES,
    DailyLimits,
    TimestampCommand,
    TimestampError,
    UsageRepository,
    allows,
    invalid_hash,
    limit_reached,
)

__all__ = [
    "Clock",
    "SealDigest",
    "SealedDigest",
    "TimestampAuthority",
    "TimestampCommand",
    "TimestampError",
    "TimestampHash",
    "TimestampUnavailable",
    "TokenTimeReader",
]


class TimestampUnavailable(Exception):
    """La autoridad no responde o responde algo que no es válido."""


class TimestampAuthority(Protocol):
    def timestamp(self, digest: bytes) -> bytes:
        """Devuelve el `TimeStampToken` DER de la huella."""
        ...


class TokenTimeReader(Protocol):
    def generation_time(self, token: bytes) -> datetime:
        """Devuelve la hora (`genTime`) que la autoridad puso en el token."""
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


@dataclass(frozen=True)
class SealedDigest:
    """Una huella sellada: el token DER, la hora del sello y la autoridad que lo dio."""

    token: bytes
    time: datetime
    authority: str


class SealDigest:
    """Sella una huella con la autoridad configurada, sin contar nada en el cupo diario."""

    def __init__(
        self,
        authority: TimestampAuthority,
        reader: TokenTimeReader,
        authority_name: str,
    ) -> None:
        self._authority = authority
        self._reader = reader
        self._authority_name = authority_name

    def seal(self, digest: bytes) -> SealedDigest:
        if len(digest) != DIGEST_BYTES:
            raise invalid_hash()
        token = self._authority.timestamp(digest)
        return SealedDigest(token, self._reader.generation_time(token), self._authority_name)
