"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from functools import lru_cache
from urllib.parse import urlparse

from api.counters import counters_from_env
from api.timestamp.application import SealDigest, TimestampHash
from api.timestamp.infrastructure.counter_usage import CounterUsage
from api.timestamp.infrastructure.rfc3161_authority import Rfc3161Authority
from api.timestamp.infrastructure.token_time import TokenTime

DEFAULT_TIMESTAMP_URL = "http://timestamp.digicert.com"


class SystemClock:
    def today(self) -> date:
        return datetime.now(UTC).date()


def timestamp_url() -> str:
    return (os.environ.get("TIMESTAMP_URL") or "").strip() or DEFAULT_TIMESTAMP_URL


@lru_cache
def get_timestamp_hash() -> TimestampHash:
    return TimestampHash(
        Rfc3161Authority(timestamp_url()),
        CounterUsage(counters_from_env(os.environ)),
        SystemClock(),
    )


def timestamp_authority_name() -> str:
    """El host de `TIMESTAMP_URL`, sin usuario, puerto ni ruta."""
    return urlparse(timestamp_url()).hostname or timestamp_url()


@lru_cache
def get_seal_digest() -> SealDigest:
    return SealDigest(
        Rfc3161Authority(timestamp_url()), TokenTime(), timestamp_authority_name()
    )
