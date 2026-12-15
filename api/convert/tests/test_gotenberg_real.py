"""Conversión con un Gotenberg real: se salta sin `GOTENBERG_URL` o sin respuesta en `/health`.

Arranque: `docker compose up gotenberg` y
`GOTENBERG_URL=http://localhost:3000 python -m pytest api/convert/tests/test_gotenberg_real.py`.
"""

import os

import httpx
import pytest

from api.convert.infrastructure.gotenberg_converter import GotenbergConverter
from api.convert.tests.conftest import SAMPLE_DOCX

URL = (os.environ.get("GOTENBERG_URL") or "").strip()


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
    pdf = GotenbergConverter(URL).convert(SAMPLE_DOCX.read_bytes(), "docx")
    assert pdf.startswith(b"%PDF-")
