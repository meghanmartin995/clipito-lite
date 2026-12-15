"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import logging
import os
from collections.abc import Mapping
from datetime import UTC, date, datetime
from functools import lru_cache

from api.convert.application import ConvertDocument
from api.convert.domain import DAILY_LIMIT_PER_IP, DailyLimits
from api.convert.infrastructure.counter_usage import CounterUsage
from api.convert.infrastructure.gotenberg_converter import GotenbergConverter
from api.counters import counters_from_env

logger = logging.getLogger(__name__)

DEFAULT_GOTENBERG_URL = "http://localhost:3000"


class SystemClock:
    def today(self) -> date:
        return datetime.now(UTC).date()


def daily_limits_from_env(environ: Mapping[str, str]) -> DailyLimits:
    """Límite por IP de `CONVERT_LIMIT_PER_IP`; vacía o no válida, el de siempre (20).

    El límite por persona no se configura.
    """
    raw = (environ.get("CONVERT_LIMIT_PER_IP") or "").strip()
    if not raw:
        return DailyLimits()
    try:
        value = int(raw)
    except ValueError:
        value = 0
    if value < 1:
        logger.warning(
            "CONVERT_LIMIT_PER_IP no es un entero mayor que 0: se usa %d",
            DAILY_LIMIT_PER_IP,
        )
        return DailyLimits()
    return DailyLimits(ip=value)


@lru_cache
def get_convert_document() -> ConvertDocument:
    converter = GotenbergConverter(
        (os.environ.get("GOTENBERG_URL") or "").strip() or DEFAULT_GOTENBERG_URL,
        (os.environ.get("GOTENBERG_USERNAME") or "").strip() or None,
        os.environ.get("GOTENBERG_PASSWORD") or None,
    )
    return ConvertDocument(
        converter,
        CounterUsage(counters_from_env(os.environ)),
        SystemClock(),
        daily_limits_from_env(os.environ),
    )
