"""`POST /api/convert` con Gotenberg falso y la app real."""

import io
import logging
import tempfile

import pytest
from fastapi.testclient import TestClient

from api.convert.application import ConverterUnavailable
from api.convert.domain import DAILY_LIMIT_PER_IP, MAX_FILE_BYTES, conversion_failed
from api.convert.router import MULTIPART_MARGIN_BYTES
from api.convert.tests.conftest import PDF, SAMPLE_DOCX, FakeConverter, unavailable
from api.proxy import RenderProxyHeaders


def test_converts_docx_sample(setup):
    s = setup()
    content = SAMPLE_DOCX.read_bytes()
    response = s.post(content, "carta-ejemplo.docx")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "no-store"
    assert response.content == PDF
    assert s.converter.calls == [(content, "docx")]
    found = s.usage.find(s.clock.today(), "client-1", "testclient")
    assert (found.client, found.ip) == (1, 1)


def test_gotenberg_gets_a_fixed_name_not_the_original(setup):
    # El nombre original no llega al conversor: solo la extensión.
    s = setup()
    s.post(b"hola", "Mi Carta Privada.TXT")
    assert s.converter.calls == [(b"hola", "txt")]


def test_rejects_file_over_limit(setup):
    s = setup()
    response = s.post(b"x" * (MAX_FILE_BYTES + 1))
    assert response.status_code == 422
    assert response.json()["error"] == "file_too_large"
    assert response.json()["detail"]
    assert s.converter.calls == []


def test_accepts_file_at_the_limit(setup):
    s = setup()
    assert s.post(b"x" * MAX_FILE_BYTES).status_code == 200
    assert len(s.converter.calls[0][0]) == MAX_FILE_BYTES


def test_rejects_content_length_over_limit(setup):
    s = setup()
    declared = MAX_FILE_BYTES + MULTIPART_MARGIN_BYTES + 1
    response = s.client.post(
        "/api/convert",
        content=b"corto",
        headers={
            "X-Client-Id": "client-1",
            "Content-Type": "multipart/form-data; boundary=x",
            "Content-Length": str(declared),
        },
    )
    assert response.status_code == 422
    assert response.json()["error"] == "file_too_large"
    assert s.converter.calls == []


def test_stops_reading_without_content_length(setup):
    s = setup()
    boundary = "frontera"

    def body():
        yield (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
            f'filename="a.docx"\r\n\r\n'
        ).encode()
        chunk = b"x" * (1024 * 1024)
        for _ in range(40):  # 40 MB: la API corta mucho antes
            yield chunk
        yield f"\r\n--{boundary}--\r\n".encode()

    response = s.client.post(
        "/api/convert",
        content=body(),
        headers={
            "X-Client-Id": "client-1",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"] == "file_too_large"
    assert s.converter.calls == []


@pytest.mark.parametrize("filename", ["programa.exe", "documento.pdf", "sinextension"])
def test_unsupported_type_is_422(setup, filename):
    s = setup()
    response = s.post(b"contenido", filename)
    assert response.status_code == 422
    assert response.json()["error"] == "unsupported_type"
    assert s.converter.calls == []


def test_empty_file_is_422(setup):
    s = setup()
    response = s.post(b"", "carta.docx")
    assert response.status_code == 422
    assert response.json()["error"] == "empty_file"
    assert s.converter.calls == []


def test_missing_file_field_is_empty_file(setup):
    s = setup()
    response = s.post(files={"otro": ("carta.docx", b"contenido")})
    assert response.status_code == 422
    assert response.json()["error"] == "empty_file"
    assert s.converter.calls == []


def test_file_without_name_is_empty_file(setup):
    s = setup()
    response = s.post(files={"file": ("", b"contenido")})
    assert response.status_code == 422
    assert response.json()["error"] == "empty_file"


def test_body_that_is_not_multipart_is_empty_file(setup):
    s = setup()
    response = s.client.post(
        "/api/convert",
        json={"file": "x"},
        headers={"X-Client-Id": "client-1"},
    )
    assert response.status_code == 422
    assert response.json()["error"] == "empty_file"


@pytest.mark.parametrize("headers", [{}, {"X-Client-Id": ""}])
def test_missing_client_id_is_a_validation_error(setup, headers):
    s = setup()
    response = s.post(headers=headers)
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], list)
    assert s.converter.calls == []


def test_limit_is_429(setup):
    s = setup()
    for _ in range(20):
        assert s.post().status_code == 200
    response = s.post()
    assert response.status_code == 429
    assert response.json()["error"] == "limit_reached"
    assert len(s.converter.calls) == 20


def test_unavailable_is_502(setup):
    s = setup(FakeConverter(error=unavailable()))
    response = s.post()
    assert response.status_code == 502
    assert response.json() == {
        "detail": "El conversor no responde",
        "error": "converter_unavailable",
    }
    found = s.usage.find(s.clock.today(), "client-1", "testclient")
    assert (found.client, found.ip) == (0, 0)


def test_unavailable_detail_does_not_leak_the_cause(setup):
    s = setup(FakeConverter(error=ConverterUnavailable("https://u:p@host/secreto")))
    assert "secreto" not in s.post().text


def test_conversion_failed_is_422(setup):
    s = setup(FakeConverter(error=conversion_failed()))
    response = s.post()
    assert response.status_code == 422
    assert response.json()["error"] == "conversion_failed"
    # Un archivo que el conversor rechaza cuenta: se reservó al empezar (#90).
    found = s.usage.find(s.clock.today(), "client-1", "testclient")
    assert (found.client, found.ip) == (1, 1)


def test_no_temporary_files(setup, monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("la API no puede crear ficheros temporales")

    monkeypatch.setattr(tempfile, "TemporaryFile", forbidden)
    monkeypatch.setattr(tempfile, "NamedTemporaryFile", forbidden)
    monkeypatch.setattr(tempfile, "mkstemp", forbidden)
    monkeypatch.setattr(tempfile.SpooledTemporaryFile, "rollover", forbidden)
    s = setup()
    content = b"y" * (2 * 1024 * 1024)
    response = s.post(content)
    assert response.status_code == 200
    assert s.converter.calls[0][0] == content


def test_logs_hold_no_file_or_client(setup, caplog):
    caplog.set_level(logging.DEBUG)
    s = setup()
    s.post(
        b"contenido-privado",
        "nombre-secreto.docx",
        headers={"X-Client-Id": "id-privado-123"},
    )
    s.post(
        b"contenido-privado",
        "nombre-secreto.exe",
        headers={"X-Client-Id": "id-privado-123"},
    )
    logged = caplog.text
    for secret in (
        "nombre-secreto",
        "id-privado-123",
        "contenido-privado",
        "testclient",
    ):
        assert secret not in logged


def test_response_is_the_converter_pdf_byte_for_byte(setup):
    pdf = b"%PDF-1.4\n" + bytes(range(256)) * 10
    s = setup(FakeConverter(pdf=pdf))
    assert s.post().content == pdf


def test_multipart_with_extra_fields_still_finds_file(setup):
    s = setup()
    response = s.client.post(
        "/api/convert",
        data={"otro": "valor"},
        files={"file": ("carta.docx", io.BytesIO(b"contenido"))},
        headers={"X-Client-Id": "client-1"},
    )
    assert response.status_code == 200
    assert s.converter.calls == [(b"contenido", "docx")]


def test_limit_per_ip_behind_proxy(setup):
    # Como arranca el CMD del Dockerfile: el proxy de Render llama desde su red
    # privada y su salto, el último de X-Forwarded-For, da la IP.
    s = setup()
    behind_proxy = TestClient(RenderProxyHeaders(s.app), client=("10.0.0.2", 40000))

    def post(client_id: str, forwarded_for: str):
        return behind_proxy.post(
            "/api/convert",
            files={"file": ("carta.docx", b"contenido")},
            headers={"X-Client-Id": client_id, "X-Forwarded-For": forwarded_for},
        )

    for n in range(DAILY_LIMIT_PER_IP):
        assert post(f"client-{n}", "203.0.113.7").status_code == 200
    blocked = post("client-nuevo", "203.0.113.7")
    assert blocked.status_code == 429
    assert blocked.json()["error"] == "limit_reached"
    # Otra IP detrás del mismo proxy tiene su propio contador.
    assert post("client-nuevo", "203.0.113.8").status_code == 200
    assert len(s.converter.calls) == DAILY_LIMIT_PER_IP + 1
    assert s.usage.find(s.clock.today(), "client-0", "203.0.113.7").ip == (
        DAILY_LIMIT_PER_IP
    )
