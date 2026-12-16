"""Almacén en Postgres (psycopg 3). Solo guarda lo ya sellado: nada personal en claro."""

from __future__ import annotations

import threading
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any

import psycopg

from api.sign_requests.application import SignStoreUnavailable
from api.sign_requests.domain import SEALED_FIELDS, WAITING, SignRequest

_PLAIN = (
    "signer_hash",
    "sender_hash",
    "client_hash",
    "kind",
    "status",
    "created_at",
    "answered_at",
    "delete_after",
    "document_sha256",
    "signed_sha256",
)
_COLUMNS = (*_PLAIN, *SEALED_FIELDS)
_SELECT = f"SELECT {', '.join(_COLUMNS)} FROM sign_requests"

_SCHEMA = (
    """
    CREATE TABLE IF NOT EXISTS sign_requests (
        signer_hash text PRIMARY KEY,
        sender_hash text NOT NULL UNIQUE,
        client_hash text NOT NULL,
        kind text NOT NULL,
        status text NOT NULL,
        created_at timestamptz NOT NULL,
        answered_at timestamptz,
        delete_after timestamptz NOT NULL,
        document_sha256 text NOT NULL DEFAULT '',
        signed_sha256 text NOT NULL DEFAULT '',
        document bytea,
        signed bytea,
        signer_name bytea,
        sender_name bytea,
        document_name bytea,
        spot bytea,
        blanks bytea,
        reason bytea,
        png bytea,
        stamp bytea,
        events bytea
    )
    """,
    "ALTER TABLE sign_requests ADD COLUMN IF NOT EXISTS stamp bytea",
    "ALTER TABLE sign_requests ADD COLUMN IF NOT EXISTS events bytea",
    "CREATE INDEX IF NOT EXISTS sign_requests_delete_after ON sign_requests (delete_after)",
    "CREATE INDEX IF NOT EXISTS sign_requests_client_hash ON sign_requests (client_hash)",
)


def _row_to_request(row: Sequence[Any]) -> SignRequest:
    values = dict(zip(_COLUMNS, row, strict=True))
    sealed = {name: bytes(values[name]) for name in SEALED_FIELDS if values[name] is not None}
    return SignRequest(
        kind=values["kind"],
        status=values["status"],
        signer_hash=values["signer_hash"],
        sender_hash=values["sender_hash"],
        client_hash=values["client_hash"],
        created_at=values["created_at"],
        answered_at=values["answered_at"],
        delete_after=values["delete_after"],
        document_sha256=values["document_sha256"],
        signed_sha256=values["signed_sha256"],
        sealed=sealed,
    )


class PostgresStore:
    def __init__(self, url: str, connect: Callable[[str], Any] | None = None) -> None:
        self._url = url
        self._connect = connect or psycopg.connect
        self._lock = threading.Lock()
        self._ready = False

    def add(self, request: SignRequest) -> None:
        values = [getattr(request, name) for name in _PLAIN]
        values += [request.sealed.get(name) for name in SEALED_FIELDS]
        marks = ", ".join(["%s"] * len(_COLUMNS))
        self._run(f"INSERT INTO sign_requests ({', '.join(_COLUMNS)}) VALUES ({marks})", values)

    def find_by_signer(self, signer_hash: str) -> SignRequest | None:
        return self._find("signer_hash", signer_hash)

    def find_by_sender(self, sender_hash: str) -> SignRequest | None:
        return self._find("sender_hash", sender_hash)

    def replace(self, request: SignRequest) -> bool:
        changing = ("status", "answered_at", "delete_after", "signed_sha256", *SEALED_FIELDS)
        assignments = ", ".join(f"{name} = %s" for name in changing)
        values = [
            request.status,
            request.answered_at,
            request.delete_after,
            request.signed_sha256,
            *(request.sealed.get(name) for name in SEALED_FIELDS),
        ]
        sql = f"UPDATE sign_requests SET {assignments} WHERE signer_hash = %s AND status = %s"
        return self._run(sql, [*values, request.signer_hash, WAITING]).rowcount > 0

    def remove(self, sender_hash: str) -> bool:
        sql = "DELETE FROM sign_requests WHERE sender_hash = %s"
        return self._run(sql, [sender_hash]).rowcount > 0

    def remove_gone(self, now: datetime) -> int:
        return self._run("DELETE FROM sign_requests WHERE delete_after <= %s", [now]).rowcount

    def remove_by_client(self, client_hash: str) -> int:
        sql = "DELETE FROM sign_requests WHERE client_hash = %s"
        return self._run(sql, [client_hash]).rowcount

    def _find(self, column: str, value: str) -> SignRequest | None:
        cursor = self._run(f"{_SELECT} WHERE {column} = %s", [value])
        row = cursor.fetchone()
        return _row_to_request(row) if row else None

    def _run(self, sql: str, params: Sequence[Any]):
        """Una conexión por llamada. Los fallos de psycopg salen como `SignStoreUnavailable`."""
        try:
            self._ensure_schema()
            with self._connect(self._url) as connection:
                cursor = connection.execute(sql, params)
                # Se lee antes de cerrar: `fetchone` y `rowcount` no sobreviven a la conexión.
                return _Result(cursor.rowcount, cursor.fetchone() if cursor.description else None)
        except psycopg.Error as error:
            raise SignStoreUnavailable("El almacén de envíos no responde") from error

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
