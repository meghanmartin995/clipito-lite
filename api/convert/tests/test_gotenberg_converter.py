"""`GotenbergConverter` con `httpx.MockTransport`: sin red."""

import base64
import logging

import httpx
import pytest

from api.convert.application import ConverterUnavailable
from api.convert.domain import ConvertError
from api.convert.infrastructure.gotenberg_converter import (
    TIMEOUT_SECONDS,
    GotenbergConverter,
)

PDF = b"%PDF-1.7\nhola\n%%EOF"


class Recorder:
    def __init__(self, respond):
        self.requests: list[httpx.Request] = []
        self._respond = respond

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self._respond(request)


def converter(respond, **kwargs):
    recorder = Recorder(respond)
    kwargs.setdefault("base_url", "http://gotenberg:3000")
    return GotenbergConverter(
        transport=httpx.MockTransport(recorder), **kwargs
    ), recorder


def test_posts_the_file_with_a_fixed_name():
    sut, recorder = converter(lambda _: httpx.Response(200, content=PDF))
    assert sut.convert(b"bytes-del-docx", "docx") == PDF
    request = recorder.requests[0]
    assert request.method == "POST"
    assert str(request.url) == "http://gotenberg:3000/forms/libreoffice/convert"
    body = request.read()
    assert b'name="files"' in body
    assert b'filename="document.docx"' in body
    assert b"bytes-del-docx" in body


def test_trailing_slash_in_base_url():
    sut, recorder = converter(
        lambda _: httpx.Response(200, content=PDF), base_url="http://gotenberg:3000/"
    )
    sut.convert(b"x", "txt")
    assert (
        str(recorder.requests[0].url)
        == "http://gotenberg:3000/forms/libreoffice/convert"
    )


def test_basic_auth_only_with_user_and_password():
    sut, recorder = converter(
        lambda _: httpx.Response(200, content=PDF), username="usuario", password="clave"
    )
    sut.convert(b"x", "txt")
    expected = "Basic " + base64.b64encode(b"usuario:clave").decode()
    assert recorder.requests[0].headers["authorization"] == expected


@pytest.mark.parametrize(
    "credentials", [{}, {"username": "usuario"}, {"password": "clave"}]
)
def test_no_auth_without_both_credentials(credentials):
    sut, recorder = converter(lambda _: httpx.Response(200, content=PDF), **credentials)
    sut.convert(b"x", "txt")
    assert "authorization" not in recorder.requests[0].headers


def test_default_timeout_is_90_seconds():
    assert TIMEOUT_SECONDS == 90.0


def _timeout(request):
    raise httpx.ReadTimeout("tiempo agotado", request=request)


def _refused(request):
    raise httpx.ConnectError("conexión rechazada", request=request)


@pytest.mark.parametrize(
    "respond",
    [
        _timeout,
        _refused,
        lambda _: httpx.Response(500),
        lambda _: httpx.Response(503),
        lambda _: httpx.Response(401),
        lambda _: httpx.Response(403),
        lambda _: httpx.Response(200, content=b"<html>no soy un pdf</html>"),
        lambda _: httpx.Response(200, content=b""),
    ],
    ids=[
        "timeout",
        "connection",
        "5xx-500",
        "5xx-503",
        "401",
        "403",
        "not-pdf",
        "empty",
    ],
)
def test_unavailable_cases(respond):
    sut, _ = converter(respond)
    with pytest.raises(ConverterUnavailable):
        sut.convert(b"x", "docx")


def test_unavailable_keeps_the_cause():
    sut, _ = converter(_timeout)
    with pytest.raises(ConverterUnavailable) as caught:
        sut.convert(b"x", "docx")
    assert isinstance(caught.value.__cause__, httpx.ReadTimeout)


@pytest.mark.parametrize("status", [400, 404, 422])
def test_4xx_is_conversion_failed(status):
    sut, _ = converter(lambda _: httpx.Response(status))
    with pytest.raises(ConvertError) as caught:
        sut.convert(b"x", "docx")
    assert caught.value.code == "CONVERSION_FAILED"


def test_logs_hold_neither_content_nor_credentials(caplog):
    caplog.set_level(logging.DEBUG)
    sut, _ = converter(
        lambda _: httpx.Response(200, content=PDF),
        username="usuario",
        password="clave-secreta",
    )
    sut.convert(b"contenido-privado", "docx")
    logged = caplog.text
    assert "contenido-privado" not in logged
    assert "clave-secreta" not in logged
    assert "usuario:" not in logged
