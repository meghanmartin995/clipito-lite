"""Contadores en Postgres (psycopg 3), en la misma base que los envíos a firmar.

La tabla `usage_counters` guarda números por ámbito, periodo y clave. La clave (id anónimo o IP)
se guarda como HMAC-SHA256 con una clave derivada de `SIGN_STORE_KEY`: la base no tiene ni el id
ni la IP en claro. Al llegar el primer periodo diario nuevo se borran los días anteriores.
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import threading
from collections.abc import Callable, Sequence
from typing import Any, TypeVar

import psycopg
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from api.counters.port import CountersUnavailable, Item, is_daily

# Fijos del módulo: el mismo secreto da siempre la misma clave, así que las cuentas siguen tras reiniciar.
_SALT = b"clipito-lite/usage-counters/v1"
_INFO = b"hmac-key"
CONNECT_TIMEOUT_SECONDS = 5

_SCHEMA = """
    CREATE TABLE IF NOT EXISTS usage_counters (
        scope text NOT NULL,
        period text NOT NULL,
        key text NOT NULL,
        value double precision NOT NULL DEFAULT 0,
        PRIMARY KEY (scope, period, key)
    )
"""
_FORGET_OLD_DAYS = "DELETE FROM usage_counters WHERE length(period) = 10 AND period < %s"
_READ = (
    "SELECT scope, key, value FROM usage_counters"
    " WHERE period = %s AND scope = ANY(%s) AND key = ANY(%s)"
)
_ADD = (
    "INSERT INTO usage_counters (scope, period, key, value) VALUES (%s, %s, %s, GREATEST(%s, 0))"
    " ON CONFLICT (scope, period, key) DO UPDATE SET value = GREATEST(usage_counters.value + %s, 0)"
)
_START_AT_ZERO = (
    "INSERT INTO usage_counters (scope, period, key, value) VALUES (%s, %s, %s, 0)"
    " ON CONFLICT (scope, period, key) DO NOTHING"
)
_LOCK = (
    "SELECT value FROM usage_counters WHERE scope = %s AND period = %s AND key = %s FOR UPDATE"
)
_INCREMENT = (
    "UPDATE usage_counters SET value = value + 1 WHERE scope = %s AND period = %s AND key = %s"
)

_Result = TypeVar("_Result")


def derive_key(secret: str) -> bytes:
    """HKDF-SHA256 a 32 bytes; distinta de la clave que cifra los envíos aunque salga del mismo secreto."""
    material = secret.encode("utf-8")
    if not material:
        raise ValueError("La clave de los contadores está vacía")
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=_SALT, info=_INFO).derive(material)


def _connect(url: str) -> Any:
    return psycopg.connect(url, autocommit=True, connect_timeout=CONNECT_TIMEOUT_SECONDS)


class PostgresCounters:
    kind = "postgres"

    def __init__(
        self, url: str, secret: str, connect: Callable[[str], Any] | None = None
    ) -> None:
        self._url = url
        self._secret = derive_key(secret)
        self._connect = connect or _connect
        self._lock = threading.Lock()
        self._connection: Any = None
        self._ready = False
        self._day: str | None = None

    def hashed(self, key: str) -> str:
        """Lo que la base guarda en lugar de `key`."""
        return hmac.new(self._secret, key.encode("utf-8"), hashlib.sha256).hexdigest()

    def read(self, period: str, items: Sequence[Item]) -> list[float]:
        named = [(scope, self.hashed(key)) for scope, key in items]

        def operation(connection: Any) -> list[float]:
            scopes = sorted({scope for scope, _ in named})
            keys = sorted({key for _, key in named})
            rows = connection.execute(_READ, [period, scopes, keys]).fetchall()
            found = {(scope, key): float(value) for scope, key, value in rows}
            return [found.get(name, 0.0) for name in named]

        return self._run(period, operation)

    def add(self, period: str, items: Sequence[Item], amount: float = 1) -> None:
        named = [(scope, self.hashed(key)) for scope, key in items]

        def operation(connection: Any) -> None:
            with connection.transaction():
                for scope, key in named:
                    connection.execute(_ADD, [scope, period, key, amount, amount])

        self._run(period, operation)

    def add_if_below(
        self, period: str, items: Sequence[Item], limits: Sequence[float]
    ) -> bool:
        # Siempre en el mismo orden, para que dos transacciones no se esperen la una a la otra.
        named = sorted(
            ((scope, self.hashed(key)), limit)
            for (scope, key), limit in zip(items, limits, strict=True)
        )

        def operation(connection: Any) -> bool:
            with connection.transaction():
                for (scope, key), _ in named:
                    connection.execute(_START_AT_ZERO, [scope, period, key])
                for (scope, key), limit in named:
                    row = connection.execute(_LOCK, [scope, period, key]).fetchone()
                    if row is not None and float(row[0]) >= limit:
                        return False
                for (scope, key), _ in named:
                    connection.execute(_INCREMENT, [scope, period, key])
                return True

        return self._run(period, operation)

    def forget_before(self, day: str) -> None:
        # `_attempt` borra los días anteriores la primera vez que ve un día nuevo.
        self._run(day, lambda connection: None)

    def ping(self) -> bool:
        """Dice si la base responde (`SELECT 1`)."""
        try:
            self._run(None, lambda connection: connection.execute("SELECT 1").fetchone())
        except CountersUnavailable:
            return False
        return True

    def _run(self, period: str | None, operation: Callable[[Any], _Result]) -> _Result:
        """Una conexión reutilizada bajo lock. Una conexión vieja se reabre una vez; los fallos salen como `CountersUnavailable`."""
        with self._lock:
            reused = self._connection is not None
            try:
                return self._attempt(period, operation)
            except (psycopg.OperationalError, psycopg.InterfaceError) as error:
                self._drop()
                if not reused:
                    raise CountersUnavailable("La base de los contadores no responde") from error
            except psycopg.Error as error:
                self._drop()
                raise CountersUnavailable("La base de los contadores no responde") from error
            try:
                return self._attempt(period, operation)
            except psycopg.Error as error:
                self._drop()
                raise CountersUnavailable("La base de los contadores no responde") from error

    def _attempt(self, period: str | None, operation: Callable[[Any], _Result]) -> _Result:
        if self._connection is None:
            self._connection = self._connect(self._url)
        connection = self._connection
        if not self._ready:
            connection.execute(_SCHEMA)
            self._ready = True
        if period is not None and is_daily(period) and (self._day is None or period > self._day):
            connection.execute(_FORGET_OLD_DAYS, [period])
            self._day = period
        return operation(connection)

    def _drop(self) -> None:
        connection, self._connection = self._connection, None
        if connection is None:
            return
        # Cerrar una conexión rota no cambia nada: el error ya se ha dado.
        with contextlib.suppress(Exception):
            connection.close()
