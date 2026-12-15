"""Raíz de composición de la conversión: variables de entorno."""

import pytest

from api.convert.application import ConvertDocument
from api.convert.wiring import DEFAULT_GOTENBERG_URL, SystemClock, get_convert_document


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    for name in ("GOTENBERG_URL", "GOTENBERG_USERNAME", "GOTENBERG_PASSWORD"):
        monkeypatch.delenv(name, raising=False)
    get_convert_document.cache_clear()
    yield
    get_convert_document.cache_clear()


def converter_of(use_case):
    return use_case._converter


def test_defaults_to_local_gotenberg_without_auth():
    use_case = get_convert_document()
    assert isinstance(use_case, ConvertDocument)
    converter = converter_of(use_case)
    assert DEFAULT_GOTENBERG_URL == "http://localhost:3000"
    assert converter._url == "http://localhost:3000/forms/libreoffice/convert"
    assert converter._auth is None


def test_reads_url_and_credentials(monkeypatch):
    monkeypatch.setenv("GOTENBERG_URL", "https://clipito-lite-gotenberg.onrender.com")
    monkeypatch.setenv("GOTENBERG_USERNAME", "usuario")
    monkeypatch.setenv("GOTENBERG_PASSWORD", "clave")
    converter = converter_of(get_convert_document())
    assert converter._url == (
        "https://clipito-lite-gotenberg.onrender.com/forms/libreoffice/convert"
    )
    assert converter._auth is not None


def test_empty_variables_count_as_unset(monkeypatch):
    monkeypatch.setenv("GOTENBERG_URL", "  ")
    monkeypatch.setenv("GOTENBERG_USERNAME", "")
    monkeypatch.setenv("GOTENBERG_PASSWORD", "")
    converter = converter_of(get_convert_document())
    assert converter._url.startswith(DEFAULT_GOTENBERG_URL)
    assert converter._auth is None


def test_use_case_is_cached():
    assert get_convert_document() is get_convert_document()


def test_system_clock_gives_a_date():
    assert SystemClock().today().year >= 2026
