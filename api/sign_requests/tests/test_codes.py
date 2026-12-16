"""El código para firmar: reglas, casos de uso, rutas y canales."""

from __future__ import annotations

import logging
from datetime import timedelta

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.counters import MemoryCounters
from api.sign_requests.application import SignRequestError
from api.sign_requests.code_application import CodeUnsent
from api.sign_requests.code_router import CODE_BODY_BYTES
from api.sign_requests.code_wiring import build_code_cases, get_code_cases
from api.sign_requests.codes import (
    CODE_TTL,
    MAX_ATTEMPTS,
    MAX_SENDS,
    RESEND_AFTER,
    clean_email,
    hash_code,
    mask,
    phone_e164,
    same_code,
)
from api.sign_requests.domain import digest
from api.sign_requests.infrastructure.code_budget import (
    CounterCodeBudget,
    app_limits_from_env,
)
from api.sign_requests.infrastructure.code_memory_store import MemoryCodeStore
from api.sign_requests.infrastructure.code_postgres_store import PostgresCodeStore
from api.sign_requests.infrastructure.code_senders import (
    LabsMobileSms,
    LleidaSms,
    ResendMail,
    TwilioSms,
    channels_from_env,
    clean_title,
    is_gsm,
    mail_message,
    sms_text,
)
from api.sign_requests.router import router
from api.sign_requests.tests.conftest import PDF, Cases, b64, make_command
from api.sign_requests.wiring import get_use_cases

PHONE = "612 345 678"
EMAIL = "Laura.Garcia@Example.COM"


class FakeChannel:
    """Canal falso: guarda lo que manda o lanza `CodeUnsent`."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str, str]] = []
        self.fail = False

    def send(self, destination: str, code: str, title: str, lang: str) -> None:
        if self.fail:
            raise CodeUnsent("el proveedor dijo que no")
        self.sent.append((destination, code, title, lang))

    @property
    def last_code(self) -> str:
        return self.sent[-1][1]


class Codes:
    """Los casos de uso del código sobre los de `Cases`, con canales falsos."""

    def __init__(self, channels=("sms", "email"), app_limits=None) -> None:
        self.base = Cases()
        self.store = MemoryCodeStore()
        self.channels = {name: FakeChannel() for name in channels}
        self.counter = iter(f"{n:06d}" for n in range(123456, 999999, 1111))
        self.cases = build_code_cases(
            self.base.store,
            self.store,
            self.base.clock,
            self.base.cipher,
            self.channels,
            type("Source", (), {"new": lambda _: next(self.counter)})(),
            CounterCodeBudget(MemoryCounters(), app_limits),
        )

    def send_request(self) -> tuple[str, str]:
        created = self.base.use_cases.send.send(make_command())
        return created.signer_token, created.sender_token

    def with_code(self, channel: str = "sms", to: str = PHONE) -> tuple[str, str]:
        signer, sender = self.send_request()
        self.cases.require.require(sender, channel, to)
        return signer, sender

    def advance(self, delta: timedelta) -> None:
        self.base.clock.advance(delta)


@pytest.fixture
def codes() -> Codes:
    return Codes()


def error_of(call) -> SignRequestError:
    with pytest.raises(SignRequestError) as caught:
        call()
    return caught.value


# ---------------------------------------------------------------- reglas


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("612345678", "+34612345678"),
        ("612 34 56 78", "+34612345678"),
        ("+34 712-345-678", "+34712345678"),
        ("0034612345678", "+34612345678"),
        ("34612345678", "+34612345678"),
        ("+44 7700 900123", "+447700900123"),
        ("912345678", None),  # fijo español
        ("+1 415 555 0100", None),  # país sin SMS
        ("hola", None),
        ("", None),
    ],
)
def test_phone_numbers(raw, expected):
    assert phone_e164(raw) == expected


def test_emails_and_masks():
    assert clean_email(EMAIL) == "Laura.Garcia@example.com"
    assert clean_email("sin-arroba") is None
    assert clean_email("a@b") is None
    assert mask("sms", "+34612345678") == "···678"
    assert mask("email", "laura@example.com") == "l···@example.com"


def test_the_code_is_kept_as_a_hash():
    stored = hash_code("123456", "sal")
    assert "123456" not in stored
    assert same_code("123456", "sal", stored)
    assert not same_code("123457", "sal", stored)
    assert not same_code("123456", "otra", stored)
    assert not same_code("12345", "sal", stored)


# ---------------------------------------------------------------- casos de uso


def test_without_a_code_nothing_is_needed(codes):
    signer, _ = codes.send_request()
    assert codes.cases.find.find(signer).needed is False
    codes.cases.gate.require_open(signer)  # no lanza


def test_send_and_verify_by_sms(codes):
    signer, sender = codes.send_request()
    assert codes.cases.require.require(sender, "sms", PHONE) == "···678"
    status = codes.cases.find.find(signer)
    assert (status.needed, status.verified, status.sent, status.to) == (True, False, False, "···678")
    assert error_of(lambda: codes.cases.gate.require_open(signer)).code == "CODE_REQUIRED"

    sent = codes.cases.send.send(signer, "es")
    assert sent.sent is True
    destination, code, title, lang = codes.channels["sms"].sent[0]
    assert (destination, title, lang) == ("+34612345678", "alquiler-trastero.pdf", "es")
    check = codes.store.find(digest(signer))
    assert code not in check.code_hash and check.code_hash
    assert all(code.encode() not in value for value in check.sealed.values())

    verified = codes.cases.verify.verify(signer, code)
    assert verified.verified is True
    codes.cases.gate.require_open(signer)


def test_email_channel(codes):
    signer, _ = codes.with_code("email", EMAIL)
    codes.cases.send.send(signer, "en")
    assert codes.channels["email"].sent[0][0] == "Laura.Garcia@example.com"
    assert codes.cases.find.find(signer).to == "L···@example.com"


def test_wrong_codes_count_down_then_lock(codes):
    signer, _ = codes.with_code()
    codes.cases.send.send(signer)
    right = codes.channels["sms"].last_code
    for left in range(MAX_ATTEMPTS - 1, 0, -1):
        error = error_of(lambda: codes.cases.verify.verify(signer, "000000"))
        assert (error.code, error.extra) == ("WRONG_CODE", {"left": left})
    assert error_of(lambda: codes.cases.verify.verify(signer, "000000")).code == "CODE_LOCKED"
    # bloqueado: ni el bueno entra
    assert error_of(lambda: codes.cases.verify.verify(signer, right)).code == "CODE_LOCKED"
    # un código nuevo empieza de cero
    codes.advance(RESEND_AFTER)
    codes.cases.send.send(signer)
    assert codes.cases.find.find(signer).left == MAX_ATTEMPTS
    assert codes.cases.verify.verify(signer, codes.channels["sms"].last_code).verified


def test_the_code_expires_after_ten_minutes(codes):
    signer, _ = codes.with_code()
    codes.cases.send.send(signer)
    codes.advance(CODE_TTL)
    assert codes.cases.find.find(signer).sent is False
    error = error_of(lambda: codes.cases.verify.verify(signer, codes.channels["sms"].last_code))
    assert error.code == "CODE_EXPIRED"


def test_resend_waits_30_seconds_and_has_a_cap(codes):
    signer, _ = codes.with_code()
    codes.cases.send.send(signer)
    error = error_of(lambda: codes.cases.send.send(signer))
    assert (error.code, error.extra) == ("TOO_SOON", {"resend_in": 30})
    codes.advance(timedelta(seconds=20))
    assert error_of(lambda: codes.cases.send.send(signer)).extra == {"resend_in": 10}
    for _ in range(MAX_SENDS - 1):
        codes.advance(RESEND_AFTER)
        codes.cases.send.send(signer)
    codes.advance(RESEND_AFTER)
    assert error_of(lambda: codes.cases.send.send(signer)).code == "NO_MORE_CODES"
    assert len(codes.channels["sms"].sent) == MAX_SENDS


def test_the_old_code_stops_working_after_a_resend(codes):
    signer, _ = codes.with_code()
    codes.cases.send.send(signer)
    old = codes.channels["sms"].last_code
    codes.advance(RESEND_AFTER)
    codes.cases.send.send(signer)
    assert error_of(lambda: codes.cases.verify.verify(signer, old)).code == "WRONG_CODE"


def test_app_daily_limit():
    codes = Codes(app_limits={"sms": 1, "email": 1})
    first, _ = codes.with_code()
    second, _ = codes.with_code(to="622345678")
    codes.cases.send.send(first)
    assert error_of(lambda: codes.cases.send.send(second)).code == "RATE_LIMITED"


def test_a_failed_send_records_nothing(codes, caplog):
    signer, sender = codes.with_code()
    codes.channels["sms"].fail = True
    with caplog.at_level(logging.WARNING):
        assert error_of(lambda: codes.cases.send.send(signer)).code == "CODE_NOT_SENT"
    assert "612" not in caplog.text and "+34" not in caplog.text
    assert codes.cases.record.find(sender).events == []
    assert codes.cases.find.find(signer).resend_in == 0


def test_channels_without_keys_are_refused():
    codes = Codes(channels=("email",))
    _signer, sender = codes.send_request()
    assert codes.cases.require.available() == ["email"]
    assert error_of(lambda: codes.cases.require.require(sender, "sms", PHONE)).code == "CHANNEL_OFF"


@pytest.mark.parametrize(("channel", "to"), [("sms", "912345678"), ("email", "nadie"), ("fax", "123")])
def test_bad_destinations(codes, channel, to):
    _, sender = codes.send_request()
    assert error_of(lambda: codes.cases.require.require(sender, channel, to)).code in {"BAD_DESTINATION", "CHANNEL_OFF"}


def test_one_code_per_request_and_only_while_waiting(codes):
    _signer, sender = codes.with_code()
    assert error_of(lambda: codes.cases.require.require(sender, "email", EMAIL)).code == "CODE_EXISTS"
    other_signer, other_sender = codes.send_request()
    codes.base.use_cases.decline.decline(other_signer, "")
    assert error_of(lambda: codes.cases.require.require(other_sender, "sms", PHONE)).code == "ALREADY_ANSWERED"
    assert error_of(lambda: codes.cases.require.require("otro", "sms", PHONE)).code == "NOT_FOUND"


def test_record_events_have_time_channel_and_masked_destination(codes):
    signer, sender = codes.with_code()
    codes.cases.send.send(signer)
    codes.advance(timedelta(seconds=40))
    codes.cases.verify.verify(signer, codes.channels["sms"].last_code)
    log = codes.cases.record.find(sender)
    assert (log.channel, log.to) == ("sms", "···678")
    assert [(e.type, e.channel, e.to) for e in log.events] == [
        ("code_sent", "sms", "···678"),
        ("code_verified", "sms", "···678"),
    ]
    assert log.events[1].at - log.events[0].at == timedelta(seconds=40)
    assert log.events[0].at.utcoffset() == timedelta(0)


def test_forget_and_expiry(codes):
    signer, _ = codes.with_code()
    assert codes.cases.forget.forget("cliente-1") == 1
    assert codes.cases.find.find(signer).needed is False
    signer, _ = codes.with_code()
    codes.advance(timedelta(days=31))
    assert codes.cases.forget.forget_expired() == 1


# ---------------------------------------------------------------- rutas


@pytest.fixture
def http(codes) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_use_cases] = lambda: codes.base.use_cases
    app.dependency_overrides[get_code_cases] = lambda: codes.cases
    return TestClient(app)


def _send(http) -> dict:
    body = {"document": b64(PDF), "document_name": "contrato.pdf", "signer_name": "Laura", "sender_name": "Meghan"}
    response = http.post("/api/sign-requests", json=body, headers={"X-Client-Id": "cliente-1"})
    assert response.status_code == 201
    return response.json()


def test_routes_from_send_to_signed(http, codes):
    created = _send(http)
    signer = {"X-Sign-Token": created["signer_token"]}
    sender = {"X-Sign-Token": created["sender_token"]}
    assert http.get("/api/sign-requests/code/channels").json() == {"channels": ["sms", "email"]}

    assert http.get("/api/sign-requests/signer/code", headers=signer).json()["needed"] is False
    response = http.post("/api/sign-requests/sender/code", json={"channel": "sms", "to": PHONE}, headers=sender)
    assert response.status_code == 201 and response.json() == {"channel": "sms", "to": "···678"}

    assert http.get("/api/sign-requests/signer/document", headers=signer).status_code == 403
    assert http.post("/api/sign-requests/signer/sign", json={"document": b64(PDF)}, headers=signer).status_code == 403
    assert http.post("/api/sign-requests/signer/decline", json={"reason": ""}, headers=signer).status_code == 403

    sent = http.post("/api/sign-requests/signer/code", json={"lang": "es"}, headers=signer)
    assert sent.status_code == 200 and sent.json()["sent"] is True and sent.json()["resend_in"] == 30
    again = http.post("/api/sign-requests/signer/code", json={}, headers=signer)
    assert again.status_code == 429 and again.json()["error"] == "too_soon" and again.json()["resend_in"] == 30

    wrong = http.post("/api/sign-requests/signer/code/verify", json={"code": "000000"}, headers=signer)
    assert wrong.status_code == 422 and wrong.json() == {"detail": "El código no es correcto", "error": "wrong_code", "left": 4}
    right = http.post("/api/sign-requests/signer/code/verify", json={"code": codes.channels["sms"].last_code}, headers=signer)
    assert right.status_code == 200 and right.json()["verified"] is True

    assert http.get("/api/sign-requests/signer/document", headers=signer).status_code == 200
    assert http.post("/api/sign-requests/signer/sign", json={"document": b64(PDF), "consent": True}, headers=signer).status_code == 200
    record = http.get("/api/sign-requests/sender/code", headers=sender).json()
    assert [e["type"] for e in record["events"]] == ["code_sent", "code_verified"]
    assert record["events"][0]["to"] == "···678" and record["events"][0]["at"].endswith("+00:00")


def test_routes_errors(http):
    created = _send(http)
    sender = {"X-Sign-Token": created["sender_token"]}
    bad = http.post("/api/sign-requests/sender/code", json={"channel": "sms", "to": "912345678"}, headers=sender)
    assert bad.status_code == 422 and bad.json()["error"] == "bad_destination"
    assert http.get("/api/sign-requests/signer/code", headers={"X-Sign-Token": "nada"}).status_code == 404
    assert http.get("/api/sign-requests/sender/code", headers=sender).json() == {"channel": None, "to": None, "events": []}
    big = http.post("/api/sign-requests/signer/code/verify", content=b"x" * (CODE_BODY_BYTES + 1), headers={"Content-Type": "application/json"})
    assert big.status_code in {413, 422}


def test_channels_endpoint_is_empty_without_keys(monkeypatch):
    for name in ("RESEND_API_KEY", "SMS_PROVIDER", "SMS_KEY", "LLEIDA_USER", "LLEIDA_KEY_SMS", "LLEIDA_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    get_use_cases.cache_clear()
    try:
        app = FastAPI()
        app.include_router(router)
        assert TestClient(app).get("/api/sign-requests/code/channels").json() == {"channels": []}
    finally:
        get_use_cases.cache_clear()


# ---------------------------------------------------------------- canales


def test_channels_from_env():
    assert channels_from_env({}) == {}
    assert list(channels_from_env({"RESEND_API_KEY": "re_x"})) == ["email"]
    lleida = channels_from_env({"LLEIDA_USER": "u", "LLEIDA_KEY_SMS": "k"})
    assert isinstance(lleida["sms"], LleidaSms)
    assert isinstance(channels_from_env({"SMS_PROVIDER": "twilio", "SMS_KEY": "AC1:t"})["sms"], TwilioSms)
    assert isinstance(channels_from_env({"SMS_PROVIDER": "labsmobile", "SMS_KEY": "u:t"})["sms"], LabsMobileSms)
    assert channels_from_env({"SMS_PROVIDER": "twilio"}) == {}
    assert channels_from_env({"SMS_PROVIDER": "lleida"}) == {}


def test_app_limits_from_env():
    assert app_limits_from_env({}) == {"sms": 200, "email": 500}
    assert app_limits_from_env({"CODE_SMS_DAILY_LIMIT": "50", "CODE_EMAIL_DAILY_LIMIT": "no"}) == {"sms": 50, "email": 500}


class Recorder:
    def __init__(self, status=200, body=None) -> None:
        self.calls = []
        self.status = status
        self.body = body if body is not None else {}

    def __call__(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return httpx.Response(self.status, json=self.body, request=httpx.Request("POST", url))


def test_lleida_body():
    post = Recorder(body={"code": 200, "request_id": "1"})
    LleidaSms("usuario", "clave", post=post).send("+34612345678", "123456", "Contrato.pdf", "es")
    url, kwargs = post.calls[0]
    assert url == "https://api.lleida.net/sms/v2/"
    assert kwargs["headers"]["Authorization"] == "x-api-key clave"
    assert kwargs["json"]["sms"] == {"user": "usuario", "dst": {"num": "+34612345678"}, "txt": "Tu código de Clipito para «Contrato»: 123456", "data_coding": "unicode"}


def test_provider_refusals_raise():
    with pytest.raises(CodeUnsent):
        LleidaSms("u", "k", post=Recorder(body={"code": 1001})).send("+34612345678", "123456", "", "es")
    with pytest.raises(CodeUnsent):
        ResendMail("re_x", post=Recorder(status=422)).send("a@b.co", "123456", "", "es")

    def down(url, **kwargs):
        raise httpx.ConnectError("caído")

    with pytest.raises(CodeUnsent):
        TwilioSms("AC1:t", post=down).send("+34612345678", "123456", "", "es")


def test_resend_body():
    post = Recorder(body={"id": "x"})
    ResendMail("re_x", post=post).send("laura@example.com", "654321", "Contrato", "es")
    url, kwargs = post.calls[0]
    assert url == "https://api.resend.com/emails"
    assert kwargs["headers"]["Authorization"] == "Bearer re_x"
    assert kwargs["json"]["from"] == "Clipito <firmas@clipito.app>"
    assert kwargs["json"]["to"] == ["laura@example.com"]
    assert kwargs["json"]["subject"] == "Tu código para firmar: 654321"
    assert "654321" in kwargs["json"]["text"] and "654321" in kwargs["json"]["html"]


def test_message_texts():
    assert sms_text("123456") == "Tu código de Clipito: 123456"
    assert sms_text("123456", "Ver https://malo.example.com ya", "en") == "Your Clipito code for “Ver ya”: 123456"
    long = sms_text("123456", "Contrato " * 40)
    assert len(long) <= 70 and long.endswith(": 123456")
    assert clean_title("escribe a x@y.com o visita web.es") == "escribe a o visita"
    assert is_gsm("Tu codigo: 123456") and not is_gsm("«x»")
    assert mail_message("111222", "", "en")["subject"] == "Your signing code: 111222"


# ---------------------------------------------------------------- Postgres (conexión falsa)


class FakeConnection:
    def __init__(self, log, row=None):
        self.log, self.row = log, row

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def execute(self, sql, params=()):
        self.log.append((" ".join(sql.split()), list(params)))
        described = sql.lstrip().startswith("SELECT") or "RETURNING" in sql
        return type("Cursor", (), {"rowcount": 1, "description": ["x"] if described else None, "fetchone": lambda _: self.row})()


def test_postgres_store_creates_its_table_and_counts_atomically():
    log = []
    store = PostgresCodeStore("postgresql://u:p@h/db", lambda url: FakeConnection(log, row=(3,)))
    assert store.count_attempt("sg") == 3
    statements = [sql for sql, _ in log]
    assert statements[0].startswith("CREATE TABLE IF NOT EXISTS sign_codes")
    assert statements[-1] == "UPDATE sign_codes SET attempts = attempts + 1 WHERE signer_hash = %s RETURNING attempts"


def test_postgres_store_keeps_nothing_in_clear(codes):
    signer, _ = codes.with_code()
    codes.cases.send.send(signer)
    check = codes.store.find(digest(signer))
    log = []
    store = PostgresCodeStore("postgresql://u:p@h/db", lambda url: FakeConnection(log))
    store.add(check)
    _, values = log[-1]
    text = " ".join(str(v) for v in values)
    assert "612345678" not in text and "···678" not in text and codes.channels["sms"].last_code not in text
