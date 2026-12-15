"""Caso de uso de la conversión a PDF y los puertos que necesita."""

from __future__ import annotations

from datetime import date
from typing import Protocol

from api.convert.domain import (
    ConvertCommand,
    ConvertError,
    DailyLimits,
    UsageRepository,
    limit_reached,
)

__all__ = [
    "Clock",
    "ConvertCommand",
    "ConvertDocument",
    "ConvertError",
    "ConverterUnavailable",
    "DocumentConverter",
]


class ConverterUnavailable(Exception):
    """El conversor no responde, falla o rechaza las credenciales."""


class DocumentConverter(Protocol):
    def convert(self, content: bytes, extension: str) -> bytes: ...


class Clock(Protocol):
    def today(self) -> date: ...


class ConvertDocument:
    def __init__(
        self,
        converter: DocumentConverter,
        usage: UsageRepository,
        clock: Clock,
        limits: DailyLimits | None = None,
    ) -> None:
        self._converter = converter
        self._usage = usage
        self._clock = clock
        self._limits = limits if limits is not None else DailyLimits()

    def convert(self, command: ConvertCommand) -> bytes:
        """Cuenta la conversión al empezar; la devuelve solo si el conversor no responde.

        Comprobar y contar en una sola operación impide que varias peticiones a la vez
        pasen del límite. Un archivo que el conversor rechaza sigue contado.
        """
        day = self._clock.today()
        if not self._usage.try_acquire(
            day, command.client_id, command.ip, self._limits
        ):
            raise limit_reached()
        try:
            return self._converter.convert(command.content, command.extension)
        except ConverterUnavailable:
            self._usage.release(day, command.client_id, command.ip)
            raise
