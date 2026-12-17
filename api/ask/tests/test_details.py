"""Datos de una imagen adjunta (`POST /api/details/read`): validación, límites, trazas sin datos
y adaptador con Haiku. Datos ficticios."""

from __future__ import annotations

import base64

import pytest
from fastapi.testclient import TestClient

from api.ask.application import AnswerAsk, ModelReply, ModelUnavailable
from api.ask.details_application import ReadDetails
from api.ask.details_domain import (
    MAX_DETAIL_IMAGE_BYTES,
    MAX_DETAILS_BODY_BYTES,
    ReadCommand,
    clean_details,
)
from api.ask.domain import AskError, DailyUsage
from api.ask.fields_domain import FieldImage
from api.ask.infrastructure.field_model import DETAILS_MODEL, FieldModelAdapter
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.tests.conftest import (
    FakeAnthropic,
    FakeClock,
    FakeGuards,
    FakeMetrics,
    FakeModel,
    FakeTracer,
    FixedUsage,
    tool_use,
)
from api.ask.wiring import get_read_details
from api.main import create_app

HEADERS = {"X-Client-Id": "client-1"}
JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="
READ = {
    "name": "Lucía Gómez Pardo",
    "dni": "48392716-a",
    "address": "Calle Mayor 3 2ºB, 28013 Madrid",
    "email": "",
    "phone": "612 345 678",
    "iban": "",
    "text": "Lucía Gómez Pardo\nDNI 48392716A\nCalle Mayor 3 2ºB, 28013 Madrid\n612 345 678",
}


class FakeDetailsModel:
    def __init__(self, output=None):
        self.output = READ if output is None else output
        self.calls: list = []

    def read_details(self, images):
        self.calls.append(list(images))
        return ModelReply(tool_calls=[{"name": "read_details", "input": self.output}], cost=0.001, model=DETAILS_MODEL)


def meter(usage=None, tracer=None):
    return AnswerAsk(FakeGuards(), FakeModel(), usage or MemoryUsage(), tracer or FakeTracer(trace_id="t-1"), FakeMetrics(), FakeClock())


def image(data=JPEG, media_type="image/jpeg"):
    return FieldImage(1, media_type, data)


# Dominio


def test_only_real_images_of_a_reasonable_size_are_read():
    ReadCommand.create("c", "ip", [image()])
    big = base64.b64encode(b"\xff\xd8\xff" + b"0" * MAX_DETAIL_IMAGE_BYTES).decode()
    for bad in [[], [image()] * 4, [image("no es base64!")], [image(JPEG, "image/png")], [image(big)]]:
        with pytest.raises(AskError):
            ReadCommand.create("c", "ip", bad)


def test_values_without_the_shape_of_their_type_are_dropped():
    details, text = clean_details(
        {**READ, "email": "no es un correo", "iban": "es91 2100 0418 4502 0005 1332", "phone": "llámame"}
    )
    assert details == {
        "name": "Lucía Gómez Pardo",
        "dni": "48392716A",
        "address": "Calle Mayor 3 2ºB, 28013 Madrid",
        "iban": "ES9121000418450200051332",
    }
    assert text.startswith("Lucía Gómez Pardo\nDNI")
    assert clean_details({"name": "{{person_1}}", "text": "x" * 900}) == ({}, "x" * 600)
    assert clean_details("nada") == ({}, "")


# Aplicación


def test_the_trace_names_what_was_found_but_never_the_values():
    tracer = FakeTracer(trace_id="t-1")
    answer = ReadDetails(meter(tracer=tracer), FakeDetailsModel()).answer(ReadCommand.create("c", "ip", [image()]))
    assert answer.details["dni"] == "48392716A"
    trace = tracer.traces[-1]
    assert trace.request == "read_details"
    assert trace.model_tool_calls == []
    recorded = repr(trace)
    for value in ("Lucía", "48392716", "Mayor", "612", JPEG[:20]):
        assert value not in recorded
    assert trace.valid_tool_calls[0]["input"]["found"] == ["address", "dni", "name", "phone"]


def test_reading_counts_in_the_daily_limits_and_stops_at_them():
    usage = MemoryUsage()
    model = FakeDetailsModel()
    ReadDetails(meter(usage=usage), model).answer(ReadCommand.create("c", "10.0.0.1", [image()]))
    assert usage.find(FakeClock().today(), "c", "10.0.0.1").ip == 1
    full = FixedUsage(DailyUsage(client=50, ip=50, app=50))
    with pytest.raises(AskError):
        ReadDetails(meter(usage=full), model).answer(ReadCommand.create("c", "ip", [image()]))
    assert len(model.calls) == 1


def test_without_a_model_it_is_unavailable():
    with pytest.raises(ModelUnavailable):
        ReadDetails(meter(), None).answer(ReadCommand.create("c", "ip", [image()]))


# Router


class RouterSetup:
    def __init__(self, model=None, usage=None):
        self.meter = meter(usage=usage)
        self.model = model or FakeDetailsModel()
        self.app = create_app()
        self.app.dependency_overrides[get_read_details] = lambda: ReadDetails(self.meter, self.model)
        self.client = TestClient(self.app)


def test_router_returns_the_details():
    setup = RouterSetup()
    response = setup.client.post("/api/details/read", json={"images": [{"media_type": "image/jpeg", "data": JPEG}]}, headers=HEADERS)
    assert response.status_code == 200
    body = response.json()
    assert body["details"] == {"name": "Lucía Gómez Pardo", "dni": "48392716A", "address": "Calle Mayor 3 2ºB, 28013 Madrid", "phone": "612 345 678"}
    assert body["model"] == DETAILS_MODEL
    assert setup.model.calls[0][0].data == JPEG


def test_router_rejects_bad_input():
    setup = RouterSetup()
    post = setup.client.post
    assert post("/api/details/read", json={"images": []}, headers=HEADERS).status_code == 422
    assert post("/api/details/read", json={"images": [{"data": "no es base64!"}]}, headers=HEADERS).status_code == 422
    assert post("/api/details/read", json={"images": [{"media_type": "image/gif", "data": JPEG}]}, headers=HEADERS).status_code == 422
    assert post("/api/details/read", json={"images": [{"data": JPEG}]}).status_code == 422
    assert setup.model.calls == []


def test_router_body_over_2_mb_is_413_before_reading_it():
    setup = RouterSetup()
    huge = "A" * (MAX_DETAILS_BODY_BYTES + 10)
    response = setup.client.post(
        "/api/details/read",
        content=f'{{"images":[{{"data":"{huge}"}}]}}',
        headers={**HEADERS, "Content-Type": "application/json"},
    )
    assert response.status_code == 413
    assert setup.model.calls == []


def test_router_says_429_at_the_limit():
    setup = RouterSetup(usage=FixedUsage(DailyUsage(client=50, ip=50, app=50)))
    response = setup.client.post("/api/details/read", json={"images": [{"data": JPEG}]}, headers=HEADERS)
    assert response.status_code == 429


def test_router_without_key_is_503(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    setup = RouterSetup()
    setup.app.dependency_overrides[get_read_details] = lambda: ReadDetails(setup.meter, None)
    assert setup.client.post("/api/details/read", json={"images": [{"data": JPEG}]}, headers=HEADERS).status_code == 503


# Adaptador


def test_adapter_reads_with_haiku_and_sends_only_the_images():
    fake = FakeAnthropic([tool_use("read_details", READ)])
    reply = FieldModelAdapter(fake, model=DETAILS_MODEL).read_details([image()])
    assert fake.kwargs["model"] == "claude-haiku-5-5"
    assert fake.kwargs["tools"][0]["name"] == "read_details"
    assert fake.kwargs["tools"][0]["strict"] is True
    content = fake.kwargs["messages"][0]["content"]
    assert content[0]["type"] == "image" and content[0]["source"]["data"] == JPEG
    assert content[-1]["type"] == "text"
    assert reply.tool_calls[0]["input"]["name"] == "Lucía Gómez Pardo"
    # 1000 de entrada a 0,10 $/M y 200 de salida a 0,50 $/M.
    assert reply.cost == pytest.approx(0.0002)
