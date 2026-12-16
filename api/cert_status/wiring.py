"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from functools import lru_cache

from api.cert_status.application import CheckCertStatus
from api.cert_status.infrastructure.counter_usage import CounterUsage
from api.cert_status.infrastructure.revocation import HttpRevocationChecker
from api.counters import counters_from_env


class SystemClock:
    def today(self) -> date:
        return datetime.now(UTC).date()


@lru_cache
def get_check_cert_status() -> CheckCertStatus:
    return CheckCertStatus(
        HttpRevocationChecker(),
        CounterUsage(counters_from_env(os.environ)),
        SystemClock(),
    )
