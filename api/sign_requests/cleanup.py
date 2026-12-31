"""Borrado de lo vencido: al arrancar y, como mucho cada seis horas, tras `/healthz`."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from datetime import datetime, timedelta

from api.sign_requests.application import SignNotConfigured

logger = logging.getLogger(__name__)

# Cada limpieza despierta la base de Netlify, que cobra por el tiempo despierta: por eso no es cada hora.
CLEANUP_INTERVAL = timedelta(hours=6)


class ExpiredCleanup:
    """Ejecuta `purge` y no repite antes de `interval`. Un fallo se registra y no sale."""

    def __init__(
        self,
        purge: Callable[[], int],
        now: Callable[[], datetime],
        interval: timedelta = CLEANUP_INTERVAL,
    ) -> None:
        self._purge = purge
        self._now = now
        self._interval = interval
        self._lock = threading.Lock()
        self._last: datetime | None = None

    def run_if_due(self) -> int | None:
        """Borra lo vencido si pasó el intervalo desde la última vez; `None` si no tocaba o falló."""
        with self._lock:
            current = self._now()
            if self._last is not None and current - self._last < self._interval:
                return None
            self._last = current
        return self._run()

    def run_now(self) -> int | None:
        """Borra lo vencido ya y cuenta la hora desde ahora (arranque de la API)."""
        with self._lock:
            self._last = self._now()
        return self._run()

    def _run(self) -> int | None:
        try:
            return self._purge()
        except SignNotConfigured:
            # Ya se registró el error de configuración al crear el almacén.
            return None
        except Exception as error:  # noqa: BLE001 - la limpieza nunca debe tumbar `/healthz`
            logger.warning("No se pudo borrar lo vencido (%s)", type(error).__name__)
            return None
