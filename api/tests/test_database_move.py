"""El traslado de la base antigua; con `TEST_DATABASE_URL`, contra una Postgres real con dos esquemas."""

from __future__ import annotations

import logging
import os
from uuid import uuid4

import psycopg
import pytest

from api.counters.postgres import _SCHEMA
from api.database_move import move_database_if_needed
from api.sign_requests.domain import SEALED_FIELDS, SignRequest
from api.sign_requests.infrastructure.postgres_store import PostgresStore
from api.sign_requests.tests.conftest import START

ENV = {"OLD_DATABASE_URL": "postgresql://old", "DATABASE_URL": "postgresql://new"}


def _never(url):
    raise AssertionError("no debía conectar")


@pytest.mark.parametrize(
    "environ",
    [
        {},
        {"DATABASE_URL": "postgresql://new"},
        {"OLD_DATABASE_URL": "postgresql://old"},
        {"OLD_DATABASE_URL": "postgresql://same", "DATABASE_URL": "postgresql://same"},
    ],
)
def test_does_nothing_without_two_different_databases(environ):
    assert move_database_if_needed(environ, _never) is None


def test_a_failure_is_logged_without_the_address_and_does_not_stop_the_api(caplog):
    def broken(url):
        raise psycopg.OperationalError("no llega a servidor-secreto")

    with caplog.at_level(logging.ERROR):
        assert move_database_if_needed(ENV, broken) is None
    assert "OperationalError" in caplog.text
    assert "servidor-secreto" not in caplog.text


@pytest.fixture
def connect():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("sin TEST_DATABASE_URL")
    # Un nombre por test, para que dos ejecuciones a la vez no se pisen.
    mark = uuid4().hex[:8]
    schemas = {ENV["OLD_DATABASE_URL"]: f"move_old_{mark}", ENV["DATABASE_URL"]: f"move_new_{mark}"}

    def drop():
        with psycopg.connect(url) as connection:
            for schema in schemas.values():
                connection.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")

    with psycopg.connect(url) as connection:
        for schema in schemas.values():
            connection.execute(f"CREATE SCHEMA {schema}")

    def open_in_schema(name):
        connection = psycopg.connect(url)
        connection.execute(f"SET search_path TO {schemas[name]}")
        return connection

    yield open_in_schema
    drop()


def _request(name: str) -> SignRequest:
    sealed = {field: f"sellado-{field}".encode() for field in SEALED_FIELDS}
    return SignRequest.start("document", f"sg-{name}", f"sd-{name}", "cl", START, "abc", sealed)


def _count(connect, url: str, value: float) -> None:
    with connect(url) as connection:
        connection.execute(
            "INSERT INTO usage_counters (scope, period, key, value) VALUES ('spend', '2026-12', 'app', %s)", [value]
        )


def test_moves_everything_once_and_never_brings_back_what_was_deleted(connect):
    old, new = (PostgresStore(ENV[name], connect) for name in ("OLD_DATABASE_URL", "DATABASE_URL"))
    old.add(_request("a"))
    old.add(_request("b"))

    assert move_database_if_needed(ENV, connect) == {"sign_requests": 2, "sign_codes": 0, "usage_counters": 0}
    assert new.find_by_sender("sd-a") == _request("a")
    assert old.find_by_sender("sd-a") == _request("a")

    assert new.remove("sd-a")
    assert move_database_if_needed(ENV, connect) is None
    assert new.find_by_sender("sd-a") is None
    assert new.find_by_sender("sd-b") == _request("b")


def test_adds_up_what_the_new_database_already_counted(connect):
    for url, value in ((ENV["OLD_DATABASE_URL"], 3), (ENV["DATABASE_URL"], 2)):
        with connect(url) as connection:
            connection.execute(_SCHEMA)
        _count(connect, url, value)
    assert move_database_if_needed(ENV, connect)["usage_counters"] == 1
    with connect(ENV["DATABASE_URL"]) as connection:
        assert connection.execute("SELECT value FROM usage_counters").fetchone()[0] == 5


def test_a_copy_cut_halfway_leaves_nothing_and_is_tried_again(connect):
    PostgresStore(ENV["OLD_DATABASE_URL"], connect).add(_request("a"))

    def old_is_down(url):
        if url == ENV["OLD_DATABASE_URL"]:
            raise psycopg.OperationalError("caída")
        return connect(url)

    assert move_database_if_needed(ENV, old_is_down) is None
    assert move_database_if_needed(ENV, connect)["sign_requests"] == 1
