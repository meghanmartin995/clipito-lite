"""Límites diarios de los códigos sobre `api.counters`: de toda la app por canal y de cada destino.

Un SMS cuesta dinero: el tope de la app (`CODE_SMS_DAILY_LIMIT`, 200; `CODE_EMAIL_DAILY_LIMIT`, 500)
acota el gasto aunque se creen muchos envíos. Cada destino recibe como mucho 8 códigos al día.
La clave del destino ya llega como huella; `api.counters` la guarda en HMAC.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from datetime import date

from api.counters import Counters

PER_DESTINATION_DAY = 8
DEFAULT_APP_DAY = {"sms": 200, "email": 500}
_ENV = {"sms": "CODE_SMS_DAILY_LIMIT", "email": "CODE_EMAIL_DAILY_LIMIT"}

logger = logging.getLogger(__name__)


def app_limits_from_env(environ: Mapping[str, str]) -> dict[str, int]:
    limits = dict(DEFAULT_APP_DAY)
    for channel, name in _ENV.items():
        raw = (environ.get(name) or "").strip()
        if not raw:
            continue
        if raw.isdigit() and int(raw) > 0:
            limits[channel] = int(raw)
        else:
            logger.warning("%s no es un entero mayor que 0: se usa %d", name, limits[channel])
    return limits


class CounterCodeBudget:
    def __init__(self, counters: Counters, app_limits: Mapping[str, int] | None = None) -> None:
        self._counters = counters
        self._app = dict(app_limits or DEFAULT_APP_DAY)

    def allow(self, day: date, channel: str, destination_hash: str) -> bool:
        return self._counters.add_if_below(
            day.isoformat(),
            [(f"code.{channel}", "app"), ("code.to", destination_hash)],
            [self._app.get(channel, 0), PER_DESTINATION_DAY],
        )
