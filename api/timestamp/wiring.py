"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from functools import lru_cache

from api.timestamp.application import TimestampHash
from api.timestamp.infrastructure.memory_usage import MemoryUsage
from api.timestamp.infrastructure.rfc3161_authority import Rfc3161Authority

DEFAULT_TIMESTAMP_URL = "http://timestamp.digicert.com"


class SystemClock:
    def today(self) -> date:
        return datetime.now(UTC).date()


def timestamp_url() -> str:
    return (os.environ.get("TIMESTAMP_URL") or "").strip() or DEFAULT_TIMESTAMP_URL


@lru_cache
def get_timestamp_hash() -> TimestampHash:
    return TimestampHash(
        Rfc3161Authority(timestamp_url()), MemoryUsage(), SystemClock()
    )
