"""Contadores de la API que sobreviven a reinicios: límites diarios y gasto del mes.

Con `DATABASE_URL` y `SIGN_STORE_KEY`, en la Postgres de los envíos, con caída a memoria si la
base no responde; sin ellas, en memoria, como en local y en los tests. No tiene router.
"""

from api.counters.fallback import FallbackCounters
from api.counters.memory import MemoryCounters
from api.counters.port import Counters, CountersUnavailable, Item, is_daily
from api.counters.postgres import PostgresCounters
from api.counters.wiring import (
    counters_from_env,
    database_status,
    forget_old_days_if_due,
    forget_shared,
)

__all__ = [
    "Counters",
    "CountersUnavailable",
    "FallbackCounters",
    "Item",
    "MemoryCounters",
    "PostgresCounters",
    "counters_from_env",
    "database_status",
    "forget_old_days_if_due",
    "forget_shared",
    "is_daily",
]
