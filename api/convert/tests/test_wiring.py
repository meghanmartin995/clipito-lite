"""Raíz de composición de la conversión: variables de entorno."""

import logging
from datetime import date

import pytest

from api.convert.application import ConvertDocument
from api.convert.domain import (
    DAILY_LIMIT_PER_CLIENT,
    DAILY_LIMIT_PER_IP,
    ConvertCommand,
    ConvertError,
)
from api.convert.infrastructure.memory_usage import MemoryUsage
from api.convert.wiring import (
    DEFAULT_GOTENBERG_URL,
    SystemClock,
    daily_limits_from_env,
    get_convert_document,
)


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    for name in (
        "GOTENBERG_URL",
        "GOTENBERG_USERNAME",
        "GOTENBERG_PASSWORD",
        "CONVERT_LIMIT_PER_IP",
    ):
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


class _Converter:
    def convert(self, content: bytes, extension: str) -> bytes:
        return b"%PDF-1.7\n%%EOF"


class _Clock:
    def today(self) -> date:
        return date(2026, 12, 15)


def _converted_from_one_ip(use_case: ConvertDocument, people: int) -> int:
    """Conversiones que pasan desde una sola IP, una por persona."""
    done = 0
    for n in range(people):
        command = ConvertCommand(b"contenido", "docx", f"client-{n}", "203.0.113.7")
        try:
            use_case.convert(command)
        except ConvertError:
            continue
        done += 1
    return done


def test_ip_limit_defaults_to_twenty():
    limits = daily_limits_from_env({})
    assert (limits.client, limits.ip) == (DAILY_LIMIT_PER_CLIENT, DAILY_LIMIT_PER_IP)
    assert limits.ip == 20


def test_ip_limit_from_env_lets_an_ip_pass_twenty(monkeypatch):
    monkeypatch.setenv("CONVERT_LIMIT_PER_IP", " 300 ")
    use_case = get_convert_document()
    assert use_case._limits.ip == 300
    assert use_case._limits.client == DAILY_LIMIT_PER_CLIENT
    use_case = ConvertDocument(
        _Converter(),
        MemoryUsage(),
        _Clock(),
        daily_limits_from_env({"CONVERT_LIMIT_PER_IP": "300"}),
    )
    assert _converted_from_one_ip(use_case, 25) == 25


def test_each_person_stays_at_twenty_with_a_higher_ip_limit():
    use_case = ConvertDocument(
        _Converter(),
        MemoryUsage(),
        _Clock(),
        daily_limits_from_env({"CONVERT_LIMIT_PER_IP": "300"}),
    )
    command = ConvertCommand(b"contenido", "docx", "client-0", "203.0.113.7")
    for _ in range(DAILY_LIMIT_PER_CLIENT):
        use_case.convert(command)
    with pytest.raises(ConvertError):
        use_case.convert(command)


def test_without_the_variable_an_ip_stops_at_twenty():
    use_case = get_convert_document()
    assert use_case._limits.ip == DAILY_LIMIT_PER_IP
    use_case = ConvertDocument(
        _Converter(), MemoryUsage(), _Clock(), daily_limits_from_env({})
    )
    assert _converted_from_one_ip(use_case, 25) == DAILY_LIMIT_PER_IP


@pytest.mark.parametrize("raw", ["", "  ", "0", "-5", "veinte", "2.5"])
def test_invalid_ip_limit_keeps_twenty(raw, caplog):
    with caplog.at_level(logging.WARNING, logger="api.convert.wiring"):
        limits = daily_limits_from_env({"CONVERT_LIMIT_PER_IP": raw})
    assert limits.ip == DAILY_LIMIT_PER_IP
    if raw.strip():
        assert "CONVERT_LIMIT_PER_IP" in caplog.text
    else:
        assert caplog.text == ""
