"""Dobles y arreglos compartidos: reloj fijo, tokens previsibles y almacén en memoria."""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.sign_requests.application import (
    CollectPhoneSignature,
    DeclineToSign,
    FindForSender,
    FindForSigner,
    FindShared,
    ForgetSent,
    GivePhoneSignature,
    RequestPhoneSignature,
    SendCommand,
    SendForSignature,
    ShareCommand,
    ShareDocument,
    SignDocument,
    Stamp,
)
from api.sign_requests.infrastructure.fernet_cipher import FernetCipher
from api.sign_requests.infrastructure.memory_limit import MemoryCreationLimit
from api.sign_requests.infrastructure.memory_store import MemoryStore
from api.sign_requests.router import router
from api.sign_requests.wiring import UseCases, get_use_cases

PDF = b"%PDF-1.7\nel contrato de Laura\n%%EOF"
SIGNED_PDF = b"%PDF-1.7\nel contrato firmado\n%%EOF"
PNG = b"\x89PNG\r\n\x1a\nfirma"
START = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)


class FakeClock:
    def __init__(self) -> None:
        self.current = START

    def now(self) -> datetime:
        return self.current

    def advance(self, delta: timedelta) -> None:
        self.current += delta


class CountingTokens:
    def __init__(self) -> None:
        self.count = 0

    def new(self) -> str:
        self.count += 1
        return f"token-{self.count}"


STAMP = Stamp(b"token-der", datetime(2026, 12, 15, 10, 0, 1, tzinfo=UTC), "tsa.example.test")


class FakeTimestamper:
    """Sellador falso: guarda las huellas que recibe y devuelve `STAMP` o lanza `error`."""

    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.calls: list[bytes] = []

    def seal(self, digest: bytes) -> Stamp:
        self.calls.append(digest)
        if self.error is not None:
            raise self.error
        return STAMP


def make_command(**changes) -> SendCommand:
    values = {
        "client_id": "cliente-1",
        "ip": "1.2.3.4",
        "document": PDF,
        "document_name": "alquiler-trastero.pdf",
        "signer_name": "Laura",
        "sender_name": "Meghan",
        "spot": {"page": 2, "x": 10.0, "y": 80.0},
        "blanks": ({"page": 1, "kind": "text", "x": 50.0, "y": 60.0, "w": 120.0, "size": 11.0},),
    }
    values.update(changes)
    return SendCommand(**values)


def make_share(**changes) -> ShareCommand:
    values = {
        "client_id": "cliente-1",
        "ip": "1.2.3.4",
        "document": PDF,
        "document_name": "alquiler-trastero.pdf",
        "sender_name": "Meghan",
    }
    values.update(changes)
    return ShareCommand(**values)


def b64(content: bytes) -> str:
    return base64.b64encode(content).decode("ascii")


class Cases:
    """Casos de uso con dobles; `store`, `clock` y `cipher` quedan a mano para inspeccionar."""

    def __init__(self, limit: int = 20, timestamper: FakeTimestamper | None = None) -> None:
        self.store = MemoryStore()
        self.clock = FakeClock()
        self.cipher = FernetCipher(FernetCipher.generate_key())
        self.tokens = CountingTokens()
        self.limit = MemoryCreationLimit(limit)
        self.timestamper = timestamper
        args = (self.store, self.clock, self.cipher)
        self.use_cases = UseCases(
            send=SendForSignature(*args, self.tokens, self.limit),
            request_phone=RequestPhoneSignature(*args, self.tokens, self.limit),
            find_for_signer=FindForSigner(*args),
            sign=SignDocument(*args, timestamper),
            give_phone=GivePhoneSignature(*args),
            decline=DeclineToSign(*args),
            find_for_sender=FindForSender(*args),
            collect_phone=CollectPhoneSignature(*args),
            forget=ForgetSent(*args),
            share=ShareDocument(*args, self.tokens, self.limit),
            find_shared=FindShared(*args),
        )


@pytest.fixture
def cases() -> Cases:
    return Cases()


@pytest.fixture
def stamped_cases() -> Cases:
    return Cases(timestamper=FakeTimestamper())


@pytest.fixture
def client(cases: Cases) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_use_cases] = lambda: cases.use_cases
    return TestClient(app)
