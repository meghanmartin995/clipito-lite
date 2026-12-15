"""Dobles compartidos: sin autoridad real ni red."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from asn1crypto import algos, cms, core, tsp
from fastapi.testclient import TestClient

from api.main import create_app
from api.timestamp.application import TimestampHash, TimestampUnavailable
from api.timestamp.infrastructure.memory_usage import MemoryUsage
from api.timestamp.wiring import get_timestamp_hash

HASH = "ab" * 32
TOKEN = b"0\x03\x02\x01\x05"  # DER cualquiera: el router solo lo pasa a base64


class FakeClock:
    def __init__(self, today: date = date(2026, 12, 15)) -> None:
        self._today = today

    def today(self) -> date:
        return self._today

    def advance(self, days: int = 1) -> None:
        self._today = date.fromordinal(self._today.toordinal() + days)


class FakeAuthority:
    """Guarda las huellas que recibe y devuelve un token, o falla con el error configurado."""

    def __init__(self, token: bytes = TOKEN, error: Exception | None = None) -> None:
        self.token = token
        self.error = error
        self.calls: list[bytes] = []

    def timestamp(self, digest: bytes) -> bytes:
        self.calls.append(digest)
        if self.error is not None:
            raise self.error
        return self.token


def unavailable() -> TimestampUnavailable:
    return TimestampUnavailable("La autoridad no responde")


class Setup:
    """La app real con la autoridad y el reloj falsos y los contadores en memoria."""

    def __init__(self, authority: FakeAuthority | None = None) -> None:
        self.authority = authority or FakeAuthority()
        self.usage = MemoryUsage()
        self.clock = FakeClock()
        self.use_case = TimestampHash(self.authority, self.usage, self.clock)
        self.app = create_app()
        self.app.dependency_overrides[get_timestamp_hash] = lambda: self.use_case
        self.client = TestClient(self.app)

    def post(
        self, body=None, headers: dict | None = None, content: bytes | None = None
    ):
        headers = {"X-Client-Id": "client-1"} if headers is None else headers
        if content is not None:
            return self.client.post("/api/timestamp", content=content, headers=headers)
        return self.client.post(
            "/api/timestamp",
            json={"hash": HASH} if body is None else body,
            headers=headers,
        )


@pytest.fixture
def setup():
    return Setup


def build_response(
    digest: bytes,
    nonce: int | None,
    *,
    status: str = "granted",
    imprint: bytes | None = None,
    algorithm: str = "sha256",
    with_token: bool = True,
) -> bytes:
    """Una `TimeStampResp` DER con un `TimeStampToken` mínimo (sin firma: el adaptador no la valida)."""
    if not with_token:
        # PKIStatusInfo con estado `granted` (0) y nada más: asn1crypto no deja serializarlo sin token.
        return b"\x30\x05\x30\x03\x02\x01\x00"
    info = {
        "version": 1,
        "policy": "1.2.3.4",
        "message_imprint": {
            "hash_algorithm": algos.DigestAlgorithm({"algorithm": algorithm}),
            "hashed_message": digest if imprint is None else imprint,
        },
        "serial_number": 7,
        "gen_time": datetime(2026, 12, 15, tzinfo=UTC),
    }
    if nonce is not None:
        info["nonce"] = nonce
    tst_info = tsp.TSTInfo(info)
    signed_data = cms.SignedData(
        {
            "version": "v3",
            "digest_algorithms": [algos.DigestAlgorithm({"algorithm": "sha256"})],
            "encap_content_info": {
                "content_type": "tst_info",
                "content": core.ParsableOctetString(tst_info.dump()),
            },
            "signer_infos": [],
        }
    )
    token = cms.ContentInfo({"content_type": "signed_data", "content": signed_data})
    return tsp.TimeStampResp(
        {"status": {"status": status}, "time_stamp_token": token}
    ).dump()
