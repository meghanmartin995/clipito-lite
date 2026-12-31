"""Traslado, una sola vez, de la base antigua (`OLD_DATABASE_URL`) a la de `DATABASE_URL`.

Copia los envíos a firmar, los códigos y los contadores tal como están: lo sellado sigue sellado y
`SIGN_STORE_KEY` no cambia. La copia y su marca van en una transacción de la base nueva, así que un
corte a medias no deja nada y el siguiente arranque la repite. Con la marca puesta no se repite: si
no, cada reinicio devolvería a la base nueva los envíos que alguien ya ha borrado.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from typing import Any

import psycopg

from api.counters import postgres as counters
from api.sign_requests.infrastructure import code_postgres_store as codes
from api.sign_requests.infrastructure import postgres_store as requests

logger = logging.getLogger(__name__)

_MARK_TABLE = "CREATE TABLE IF NOT EXISTS database_moves (name text PRIMARY KEY, moved_at timestamptz NOT NULL)"
_MARK = "INSERT INTO database_moves (name, moved_at) VALUES ('render', now()) ON CONFLICT DO NOTHING"

_KEEP = "ON CONFLICT DO NOTHING"
# Lo que ya se haya contado en la base nueva antes de la copia se suma, no se pierde.
_ADD_UP = "ON CONFLICT (scope, period, key) DO UPDATE SET value = usage_counters.value + EXCLUDED.value"
_TABLES = (
    ("sign_requests", requests._COLUMNS, _KEEP),
    ("sign_codes", codes._COLUMNS, _KEEP),
    ("usage_counters", ("scope", "period", "key", "value"), _ADD_UP),
)
_SCHEMAS = (*requests._SCHEMA, *codes._SCHEMA, counters._SCHEMA)


def _connect(url: str) -> Any:
    return psycopg.connect(url, connect_timeout=30)


def move_database_if_needed(
    environ: Mapping[str, str], connect: Callable[[str], Any] = _connect
) -> dict[str, int] | None:
    """Filas copiadas por tabla; `None` si no hay nada que trasladar, ya se hizo o falló."""
    old_url = (environ.get("OLD_DATABASE_URL") or "").strip()
    new_url = (environ.get("DATABASE_URL") or "").strip()
    if not old_url or not new_url or old_url == new_url:
        return None
    try:
        moved = _move(old_url, new_url, connect)
    except psycopg.Error as error:
        # Sin el detalle: el de psycopg puede llevar el servidor y el usuario.
        logger.error("No se pudo trasladar la base (%s)", type(error).__name__)
        return None
    if moved is not None:
        logger.warning("Base trasladada: %s", moved)
    return moved


def _move(old_url: str, new_url: str, connect: Callable[[str], Any]) -> dict[str, int] | None:
    with connect(new_url) as new:
        new.execute(_MARK_TABLE)
        if new.execute(_MARK).rowcount == 0:
            return None
        for statement in _SCHEMAS:
            new.execute(statement)
        with connect(old_url) as old:
            for statement in _SCHEMAS:
                old.execute(statement)
            return {
                table: _copy(old, new, table, columns, conflict)
                for table, columns, conflict in _TABLES
            }


def _copy(old: Any, new: Any, table: str, columns: tuple[str, ...], conflict: str) -> int:
    names = ", ".join(columns)
    marks = ", ".join(["%s"] * len(columns))
    count = 0
    # Fila a fila: un envío lleva documentos de varios MB y el servidor tiene 512 MB.
    with old.cursor(name=f"move_{table}") as rows:
        rows.itersize = 1
        rows.execute(f"SELECT {names} FROM {table}")
        for row in rows:
            new.execute(f"INSERT INTO {table} ({names}) VALUES ({marks}) {conflict}", row)
            count += 1
    return count
