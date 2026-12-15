"""Una Postgres falsa que entiende las sentencias de `api.counters.postgres` y guarda lo que recibe."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Any

import psycopg

from api.counters import postgres

SECRET = "secreto-de-prueba"
URL = "postgresql://u:p@h/db"


class FakeCursor:
    def __init__(self, rows: list[tuple]) -> None:
        self._rows = rows

    def fetchone(self) -> tuple | None:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[tuple]:
        return list(self._rows)


class FakeDatabase:
    """Las filas de `usage_counters` y el registro de cada sentencia con sus parámetros."""

    def __init__(self) -> None:
        self.rows: dict[tuple[str, str, str], float] = {}
        self.log: list[tuple[str, list[Any]]] = []
        self.schema_created = 0
        self.fail: Exception | None = None
        self.connections = 0

    def connect(self, url: str) -> FakeConnection:
        if self.fail is not None:
            raise self.fail
        self.connections += 1
        return FakeConnection(self)


class FakeConnection:
    def __init__(self, database: FakeDatabase) -> None:
        self.database = database
        self.closed = False

    @contextmanager
    def transaction(self):
        yield

    def close(self) -> None:
        self.closed = True

    def execute(self, sql: str, params: list[Any] | None = None) -> FakeCursor:
        db = self.database
        if db.fail is not None:
            raise db.fail
        params = list(params or [])
        db.log.append((sql, params))
        rows = db.rows
        if sql == postgres._SCHEMA:
            db.schema_created += 1
            return FakeCursor([])
        if sql == postgres._FORGET_OLD_DAYS:
            for name in [n for n in rows if len(n[1]) == 10 and n[1] < params[0]]:
                del rows[name]
            return FakeCursor([])
        if sql == postgres._READ:
            period, scopes, keys = params
            found = [
                (scope, key, value)
                for (scope, p, key), value in rows.items()
                if p == period and scope in scopes and key in keys
            ]
            return FakeCursor(found)
        if sql == postgres._ADD:
            scope, period, key, amount, _ = params
            name = (scope, period, key)
            rows[name] = max(0.0, rows.get(name, 0.0) + amount)
            return FakeCursor([])
        if sql == postgres._START_AT_ZERO:
            rows.setdefault(tuple(params), 0.0)
            return FakeCursor([])
        if sql == postgres._LOCK:
            name = tuple(params)
            return FakeCursor([(rows[name],)] if name in rows else [])
        if sql == postgres._INCREMENT:
            name = tuple(params)
            rows[name] = rows.get(name, 0.0) + 1
            return FakeCursor([])
        if sql == "SELECT 1":
            return FakeCursor([(1,)])
        raise AssertionError(f"Sentencia inesperada: {sql}")


def counters_on(database: FakeDatabase, secret: str = SECRET) -> postgres.PostgresCounters:
    return postgres.PostgresCounters(URL, secret, connect=database.connect)


def operational_error() -> psycopg.OperationalError:
    return psycopg.OperationalError("connection refused")
