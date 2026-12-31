"""Elige dónde viven los contadores según el entorno."""

from __future__ import annotations

import hashlib
import logging
import threading
import time
from collections.abc import Callable, Mapping
from datetime import UTC, datetime

from api.counters.fallback import FallbackCounters
from api.counters.memory import MemoryCounters
from api.counters.port import Counters
from api.counters.postgres import PostgresCounters

logger = logging.getLogger(__name__)

DATABASE_CHECK_SECONDS = 30.0
FORGET_EVERY_SECONDS = 6 * 3600.0

_lock = threading.Lock()
_shared: dict[str, FallbackCounters] = {}
_checked: dict[str, tuple[float, str]] = {}
_last_forget: list[float] = []


def _name(url: str, secret: str) -> str:
    # Clave del diccionario sin guardar la URL ni el secreto en claro.
    return hashlib.sha256(f"{url}\n{secret}".encode()).hexdigest()


def counters_from_env(environ: Mapping[str, str]) -> Counters:
    """Con `DATABASE_URL` y `SIGN_STORE_KEY`, Postgres con caída a memoria, una instancia por base.

    Sin `DATABASE_URL` (local, tests), una memoria nueva en cada llamada, para que cada caso de uso
    cuente aparte como antes. Con base y sin clave, memoria y un aviso en el log, sin guardar claves
    en claro.
    """
    url = (environ.get("DATABASE_URL") or "").strip()
    if not url:
        return MemoryCounters()
    secret = (environ.get("SIGN_STORE_KEY") or "").strip()
    if not secret:
        logger.warning("SIGN_STORE_KEY falta o está vacía: los contadores viven en memoria")
        return MemoryCounters()
    name = _name(url, secret)
    with _lock:
        counters = _shared.get(name)
        if counters is None:
            counters = FallbackCounters(PostgresCounters(url, secret))
            _shared[name] = counters
        return counters


def database_status(
    environ: Mapping[str, str], clock: Callable[[], float] = time.monotonic
) -> str:
    """`ok`, `unavailable` o `not_configured`. Prueba la base como mucho una vez cada 30 segundos."""
    counters = counters_from_env(environ)
    if not isinstance(counters, FallbackCounters):
        return "not_configured"
    name = _name(
        (environ.get("DATABASE_URL") or "").strip(), (environ.get("SIGN_STORE_KEY") or "").strip()
    )
    now = clock()
    with _lock:
        cached = _checked.get(name)
    if cached is not None and now - cached[0] < DATABASE_CHECK_SECONDS:
        return cached[1]
    status = "ok" if counters.ping() else "unavailable"
    with _lock:
        _checked[name] = (now, status)
    return status


def forget_old_days_if_due(
    environ: Mapping[str, str],
    today: Callable[[], str] = lambda: datetime.now(UTC).date().isoformat(),
    clock: Callable[[], float] = time.monotonic,
) -> bool:
    """Borra de la base los recuentos de días anteriores, como mucho una vez cada seis horas.

    Lo llama `/healthz` en segundo plano, así que los de un día se borran al empezar el siguiente
    aunque nadie cuente nada. Sin base no hace nada. Devuelve si lo intentó.
    """
    counters = counters_from_env(environ)
    if not isinstance(counters, FallbackCounters):
        return False
    now = clock()
    with _lock:
        if _last_forget and now - _last_forget[0] < FORGET_EVERY_SECONDS:
            return False
        _last_forget[:] = [now]
    try:
        counters.forget_before(today())
    except Exception:  # noqa: BLE001 - la limpieza no cambia el 200 de /healthz
        logger.warning("No se pudieron borrar los recuentos de días anteriores")
    return True


def forget_shared() -> None:
    """Olvida las instancias compartidas y las comprobaciones (tests)."""
    with _lock:
        _shared.clear()
        _checked.clear()
        _last_forget.clear()
