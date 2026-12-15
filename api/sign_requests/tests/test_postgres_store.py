"""El adaptador de Postgres, con una conexión falsa; con `TEST_DATABASE_URL` también contra una real."""

from __future__ import annotations

import os
from datetime import timedelta

import psycopg
import pytest

from api.sign_requests.application import SignStoreUnavailable
from api.sign_requests.domain import SEALED_FIELDS, SignRequest
from api.sign_requests.infrastructure.postgres_store import PostgresStore
from api.sign_requests.tests.conftest import START


class FakeCursor:
    def __init__(self, rows, rowcount, described):
        self._rows = rows
        self.rowcount = rowcount
        self.description = ["x"] if described else None

    def fetchone(self):
        return self._rows[0] if self._rows else None


class FakeConnection:
    def __init__(self, log, rows=(), rowcount=1, fail=None):
        self.log, self.rows, self.rowcount, self.fail = log, list(rows), rowcount, fail

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def execute(self, sql, params=()):
        if self.fail:
            raise self.fail
        self.log.append((" ".join(sql.split()), list(params)))
        return FakeCursor(self.rows, self.rowcount, sql.lstrip().startswith("SELECT"))


def store_with(log, **kwargs):
    return PostgresStore("postgresql://u:p@h/db", lambda url: FakeConnection(log, **kwargs))


def sealed_request() -> SignRequest:
    sealed = {name: f"sellado-{name}".encode() for name in SEALED_FIELDS}
    return SignRequest.start("document", "sg", "sd", "cl", START, "abc", sealed)


def test_schema_is_created_once_with_sealed_columns_as_bytea():
    log = []
    store = store_with(log)
    store.remove("x")
    store.remove("y")
    creates = [sql for sql, _ in log if sql.startswith("CREATE TABLE")]
    assert len(creates) == 1
    assert all(f"{name} bytea" in creates[0] for name in SEALED_FIELDS)
    assert any("sign_requests_delete_after" in sql for sql, _ in log)


def test_add_writes_hashes_and_sealed_content_only():
    log = []
    store_with(log).add(sealed_request())
    sql, params = log[-1]
    assert sql.startswith("INSERT INTO sign_requests")
    assert "sg" in params and "sd" in params and "cl" in params
    assert b"sellado-document" in params
    assert not any(isinstance(p, str) and "Laura" in p for p in params)


def test_replace_is_conditional_on_waiting():
    log = []
    request = sealed_request().answer_with_signature(START, {})
    assert store_with(log, rowcount=1).replace(request) is True
    sql, params = log[-1]
    assert "WHERE signer_hash = %s AND status = %s" in sql
    assert params[-2:] == ["sg", "waiting"]
    assert store_with([], rowcount=0).replace(request) is False


def test_find_maps_the_row_back_to_a_request():
    request = sealed_request()
    row = (
        "sg", "sd", "cl", "document", "waiting", START, None, request.delete_after, "abc", "",
        *(request.sealed[name] for name in SEALED_FIELDS),
    )
    found = store_with([], rows=[row]).find_by_signer("sg")
    assert found == request
    assert store_with([], rows=[]).find_by_sender("nada") is None


def test_missing_sealed_columns_are_left_out():
    row = ("sg", "sd", "cl", "signature", "waiting", START, None, START, "", "",
           *(None for _ in SEALED_FIELDS))
    assert store_with([], rows=[row]).find_by_signer("sg").sealed == {}


def test_deletes_report_how_many():
    assert store_with([], rowcount=3).remove_gone(START) == 3
    assert store_with([], rowcount=2).remove_by_client("cl") == 2
    assert store_with([], rowcount=0).remove("sd") is False


def test_psycopg_failures_become_unavailable_keeping_the_cause():
    cause = psycopg.OperationalError("password=hunter2 host=interno")
    store = PostgresStore("postgresql://u:p@h/db", lambda url: FakeConnection([], fail=cause))
    with pytest.raises(SignStoreUnavailable) as caught:
        store.find_by_signer("sg")
    assert caught.value.__cause__ is cause
    assert "hunter2" not in str(caught.value)


def test_failed_schema_is_retried_next_time():
    log = []
    calls = {"n": 0}

    def connect(url):
        calls["n"] += 1
        if calls["n"] == 1:
            return FakeConnection(log, fail=psycopg.OperationalError("caída"))
        return FakeConnection(log)

    store = PostgresStore("postgresql://u:p@h/db", connect)
    with pytest.raises(SignStoreUnavailable):
        store.remove("x")
    assert store.remove("x") is True


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="sin TEST_DATABASE_URL")
def test_against_a_real_database():
    store = PostgresStore(os.environ["TEST_DATABASE_URL"])
    request = sealed_request()
    store.add(request)
    try:
        assert store.find_by_sender("sd") == request
        assert store.replace(request.answer_with_signature(START, {})) is True
        assert store.replace(request.answer_with_signature(START, {})) is False
        assert store.remove_gone(START + timedelta(days=60)) >= 1
    finally:
        store.remove_by_client("cl")


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="sin TEST_DATABASE_URL")
def test_against_a_real_database_remove_gone_keeps_what_is_alive():
    store = PostgresStore(os.environ["TEST_DATABASE_URL"])
    sealed = {name: f"sellado-{name}".encode() for name in SEALED_FIELDS}
    waiting = SignRequest.start("document", "sg-w", "sd-w", "cl-gone", START, "abc", sealed)
    answered = SignRequest.start("document", "sg-a", "sd-a", "cl-gone", START, "abc", sealed)
    answered = answered.answer_with_signature(START, {})
    store.add(waiting)
    store.add(answered)
    try:
        assert store.remove_gone(START + timedelta(days=8)) >= 1
        assert store.find_by_sender("sd-a") is None
        assert store.find_by_sender("sd-w") == waiting
        assert store.remove_gone(START + timedelta(days=31)) >= 1
        assert store.find_by_sender("sd-w") is None
    finally:
        store.remove_by_client("cl-gone")
