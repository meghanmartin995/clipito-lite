"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from functools import lru_cache

from api.convert.application import ConvertDocument
from api.convert.infrastructure.counter_usage import CounterUsage
from api.convert.infrastructure.gotenberg_converter import GotenbergConverter
from api.counters import counters_from_env

DEFAULT_GOTENBERG_URL = "http://localhost:3000"


class SystemClock:
    def today(self) -> date:
        return datetime.now(UTC).date()


@lru_cache
def get_convert_document() -> ConvertDocument:
    converter = GotenbergConverter(
        (os.environ.get("GOTENBERG_URL") or "").strip() or DEFAULT_GOTENBERG_URL,
        (os.environ.get("GOTENBERG_USERNAME") or "").strip() or None,
        os.environ.get("GOTENBERG_PASSWORD") or None,
    )
    return ConvertDocument(
        converter, CounterUsage(counters_from_env(os.environ)), SystemClock()
    )
