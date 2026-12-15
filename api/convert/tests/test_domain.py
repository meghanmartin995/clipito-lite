"""Reglas del dominio de la conversión: comando, errores y límite diario."""

import pytest

from api.convert.domain import (
    DAILY_LIMIT_PER_CLIENT,
    DAILY_LIMIT_PER_IP,
    DOCUMENT_EXTENSIONS,
    MAX_FILE_BYTES,
    ConvertCommand,
    ConvertError,
    DailyLimits,
    DailyUsage,
    allows,
    conversion_failed,
    empty_file,
    file_too_large,
    limit_reached,
    unsupported_type,
)

ACCEPTED = [
    "doc", "docx", "odt", "rtf", "txt", "pages", "xls", "xlsx",
    "ods", "csv", "ppt", "pptx", "odp", "key", "numbers",
]  # fmt: skip


def create(filename="carta.docx", content=b"x"):
    return ConvertCommand.create(filename, content, "client-1", "1.2.3.4")


def test_limits_are_the_ones_of_the_spec():
    assert MAX_FILE_BYTES == 20 * 1024 * 1024
    assert DAILY_LIMIT_PER_CLIENT == 20
    assert DAILY_LIMIT_PER_IP == 20
    assert DOCUMENT_EXTENSIONS == frozenset(ACCEPTED)


@pytest.mark.parametrize("extension", ACCEPTED)
def test_accepts_every_document_extension(extension):
    command = create(f"archivo.{extension}")
    assert command.extension == extension
    assert command.content == b"x"
    assert command.client_id == "client-1"
    assert command.ip == "1.2.3.4"


def test_extension_ignores_case():
    assert create("CARTA.DOCX").extension == "docx"


def test_command_is_immutable():
    with pytest.raises(AttributeError):
        create().extension = "txt"


@pytest.mark.parametrize(
    "filename", ["programa.exe", "documento.pdf", "foto.png", "sinextension"]
)
def test_rejects_unsupported_extension(filename):
    with pytest.raises(ConvertError) as caught:
        create(filename)
    assert caught.value.code == "UNSUPPORTED_TYPE"
    assert caught.value.kind == "VALIDATION"


@pytest.mark.parametrize(
    ("filename", "content"), [("carta.docx", b""), ("", b"x"), ("   ", b"x")]
)
def test_rejects_empty_file_or_name(filename, content):
    with pytest.raises(ConvertError) as caught:
        create(filename, content)
    assert caught.value.code == "EMPTY_FILE"


def test_size_limit_is_inclusive():
    assert len(create(content=b"x" * MAX_FILE_BYTES).content) == MAX_FILE_BYTES
    with pytest.raises(ConvertError) as caught:
        create(content=b"x" * (MAX_FILE_BYTES + 1))
    assert caught.value.code == "FILE_TOO_LARGE"


@pytest.mark.parametrize(
    ("factory", "code", "kind"),
    [
        (file_too_large, "FILE_TOO_LARGE", "VALIDATION"),
        (unsupported_type, "UNSUPPORTED_TYPE", "VALIDATION"),
        (empty_file, "EMPTY_FILE", "VALIDATION"),
        (conversion_failed, "CONVERSION_FAILED", "VALIDATION"),
        (limit_reached, "LIMIT_REACHED", "RATE_LIMITED"),
    ],
)
def test_error_catalog(factory, code, kind):
    error = factory()
    assert (error.code, error.kind) == (code, kind)
    assert error.message
    assert str(error) == error.message


def test_allows_below_both_limits():
    limits = DailyLimits()
    assert allows(DailyUsage(19, 19), limits)
    assert not allows(DailyUsage(20, 0), limits)
    assert not allows(DailyUsage(0, 20), limits)
