"""Almacén en Postgres de los códigos para firmar (psycopg 3), en su propia tabla `sign_codes`.

La tabla se crea sola la primera vez (`CREATE TABLE IF NOT EXISTS`). Solo guarda lo ya sellado:
el destino, el destino enmascarado y los eventos van cifrados; el código, como huella PBKDF2.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any

import psycopg

from api.sign_requests.application import SignStoreUnavailable
from api.sign_requests.codes import CODE_SEALED_FIELDS, CodeCheck

_PLAIN = (
    "signer_hash",
    "client_hash",
    "channel",
    "created_at",
    "delete_after",
    "code_hash",
    "code_expires_at",
    "attempts",
    "sends",
    "last_sent_at",
    "verified_at",
)
_COLUMNS = (*_PLAIN, *CODE_SEALED_FIELDS)
_SELECT = f"SELECT {', '.join(_COLUMNS)} FROM sign_codes"

_SCHEMA = (
    """
    CREATE TABLE IF NOT EXISTS sign_codes (
        signer_hash text PRIMARY KEY,
        client_hash text NOT NULL,
        channel text NOT NULL,
        created_at timestamptz NOT NULL,
        delete_after timestamptz NOT NULL,
        code_hash text NOT NULL DEFAULT '',
        code_expires_at timestamptz,
        attempts integer NOT NULL DEFAULT 0,
        sends integer NOT NULL DEFAULT 0,
        last_sent_at timestamptz,
        verified_at timestamptz,
        destination bytea,
        masked bytea,
        events bytea
    )
    """,
    "CREATE INDEX IF NOT EXISTS sign_codes_delete_after ON sign_codes (delete_after)",
    "CREATE INDEX IF NOT EXISTS sign_codes_client_hash ON sign_codes (client_hash)",
)


def _row_to_check(row: Sequence[Any]) -> CodeCheck:
    values = dict(zip(_COLUMNS, row, strict=True))
    sealed = {name: bytes(values[name]) for name in CODE_SEALED_FIELDS if values[name] is not None}
    return CodeCheck(**{name: values[name] for name in _PLAIN}, sealed=sealed)


class PostgresCodeStore:
    def __init__(self, url: str, connect: Callable[[str], Any] | None = None) -> None:
        self._url = url
        self._connect = connect or psycopg.connect
        self._lock = threading.Lock()
        self._ready = False

    def add(self, check: CodeCheck) -> bool:
        values = [getattr(check, name) for name in _PLAIN]
        values += [check.sealed.get(name) for name in CODE_SEALED_FIELDS]
        marks = ", ".join(["%s"] * len(_COLUMNS))
        sql = (
            f"INSERT INTO sign_codes ({', '.join(_COLUMNS)}) VALUES ({marks}) "
            "ON CONFLICT (signer_hash) DO NOTHING"
        )
        return self._run(sql, values).rowcount > 0

    def find(self, signer_hash: str) -> CodeCheck | None:
        row = self._run(f"{_SELECT} WHERE signer_hash = %s", [signer_hash]).fetchone()
        return _row_to_check(row) if row else None

    def save(self, check: CodeCheck) -> None:
        changing = (
            "code_hash",
            "code_expires_at",
            "attempts",
            "sends",
            "last_sent_at",
            "verified_at",
            *CODE_SEALED_FIELDS,
        )
        assignments = ", ".join(f"{name} = %s" for name in changing)
        values = [getattr(check, name) for name in changing[:6]]
        values += [check.sealed.get(name) for name in CODE_SEALED_FIELDS]
        self._run(f"UPDATE sign_codes SET {assignments} WHERE signer_hash = %s", [*values, check.signer_hash])

    def count_attempt(self, signer_hash: str) -> int:
        sql = "UPDATE sign_codes SET attempts = attempts + 1 WHERE signer_hash = %s RETURNING attempts"
        row = self._run(sql, [signer_hash]).fetchone()
        return int(row[0]) if row else 0

    def remove_gone(self, now: datetime) -> int:
        return self._run("DELETE FROM sign_codes WHERE delete_after <= %s", [now]).rowcount

    def remove_by_client(self, client_hash: str) -> int:
        return self._run("DELETE FROM sign_codes WHERE client_hash = %s", [client_hash]).rowcount

    def _run(self, sql: str, params: Sequence[Any]):
        """Una conexión por llamada. Los fallos de psycopg salen como `SignStoreUnavailable`."""
        try:
            self._ensure_schema()
            with self._connect(self._url) as connection:
                cursor = connection.execute(sql, params)
                return _Result(cursor.rowcount, cursor.fetchone() if cursor.description else None)
        except psycopg.Error as error:
            raise SignStoreUnavailable("El almacén de códigos no responde") from error

    def _ensure_schema(self) -> None:
        with self._lock:
            if self._ready:
                return
            with self._connect(self._url) as connection:
                for statement in _SCHEMA:
                    connection.execute(statement)
            self._ready = True


class _Result:
    def __init__(self, rowcount: int, row: Sequence[Any] | None) -> None:
        self.rowcount = rowcount
        self._row = row

    def fetchone(self) -> Sequence[Any] | None:
        return self._row
