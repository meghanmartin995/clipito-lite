"""Dobles compartidos: sin Gotenberg real."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.convert.application import ConvertDocument, ConverterUnavailable
from api.convert.infrastructure.memory_usage import MemoryUsage
from api.convert.wiring import get_convert_document
from api.main import create_app

PDF = b"%PDF-1.7\nconvertido\n%%EOF"
SAMPLE_DOCX = (
    Path(__file__).resolve().parents[3] / "docs" / "samples" / "carta-ejemplo.docx"
)


class FakeClock:
    def __init__(self, today: date = date(2026, 12, 15)) -> None:
        self._today = today

    def today(self) -> date:
        return self._today

    def advance(self, days: int = 1) -> None:
        self._today = date.fromordinal(self._today.toordinal() + days)


class FakeConverter:
    """Guarda lo que recibe y devuelve un PDF, o falla con el error configurado."""

    def __init__(self, pdf: bytes = PDF, error: Exception | None = None) -> None:
        self.pdf = pdf
        self.error = error
        self.calls: list[tuple[bytes, str]] = []

    def convert(self, content: bytes, extension: str) -> bytes:
        self.calls.append((content, extension))
        if self.error is not None:
            raise self.error
        return self.pdf


class Setup:
    """La app real con el conversor y el reloj falsos y los contadores en memoria."""

    def __init__(self, converter: FakeConverter | None = None) -> None:
        self.converter = converter or FakeConverter()
        self.usage = MemoryUsage()
        self.clock = FakeClock()
        self.use_case = ConvertDocument(self.converter, self.usage, self.clock)
        self.app = create_app()
        self.app.dependency_overrides[get_convert_document] = lambda: self.use_case
        self.client = TestClient(self.app)

    def post(
        self,
        content: bytes = b"contenido",
        filename: str = "carta.docx",
        headers: dict | None = None,
        files: dict | None = None,
    ):
        headers = {"X-Client-Id": "client-1"} if headers is None else headers
        if files is None:
            files = {"file": (filename, content)}
        return self.client.post("/api/convert", files=files, headers=headers)


@pytest.fixture
def setup():
    return Setup


def unavailable() -> ConverterUnavailable:
    return ConverterUnavailable("Gotenberg no responde")
