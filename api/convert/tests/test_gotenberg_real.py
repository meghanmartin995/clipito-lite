"""Conversión con un Gotenberg real: se salta sin `GOTENBERG_URL` o sin respuesta en `/health`.

Arranque: `docker compose up gotenberg` y
`GOTENBERG_URL=http://localhost:3000 python -m pytest api/convert/tests/test_gotenberg_real.py`.
"""

import io
import os
from pathlib import Path

import httpx
import pytest

from api.convert.infrastructure.gotenberg_converter import GotenbergConverter
from api.convert.tests.conftest import SAMPLE_DOCX

SAMPLES = Path(__file__).resolve().parents[3] / "docs" / "samples"

URL = (os.environ.get("GOTENBERG_URL") or "").strip()
USERNAME = os.environ.get("GOTENBERG_USERNAME") or None
PASSWORD = os.environ.get("GOTENBERG_PASSWORD") or None


def _is_up() -> bool:
    if not URL:
        return False
    try:
        return httpx.get(f"{URL.rstrip('/')}/health", timeout=3).status_code == 200
    except httpx.HTTPError:
        return False


pytestmark = pytest.mark.skipif(
    not _is_up(), reason="Sin GOTENBERG_URL o sin respuesta en /health"
)


def test_real_docx_to_pdf():
    pdf = GotenbergConverter(URL, USERNAME, PASSWORD).convert(SAMPLE_DOCX.read_bytes(), "docx")
    assert pdf.startswith(b"%PDF-")


def test_real_pages_keeps_table_text():
    # Pages 14: Gotenberg 8.15.3 (LibreOffice 24.8) dejaba solo el título.
    pypdf = pytest.importorskip("pypdf")
    sample = SAMPLES / "reserva-ficticia.pages"
    pdf = GotenbergConverter(URL, USERNAME, PASSWORD).convert(sample.read_bytes(), "pages")
    text = " ".join(
        page.extract_text() or "" for page in pypdf.PdfReader(io.BytesIO(pdf)).pages
    )
    assert "Ficha de reserva ficticia" in text
    for cell in ("Nombre", "Entrada", "Noches", "Ana Prueba", "Lunes", "Luis Ejemplo", "Dos"):
        assert cell in text
