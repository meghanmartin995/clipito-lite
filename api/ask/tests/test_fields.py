"""Mapa de huecos y respuestas guiadas (#224): validación, guardrails, límites y adaptador."""

from __future__ import annotations

from datetime import date
from types import SimpleNamespace

import anthropic
import httpx
import pytest
from fastapi.testclient import TestClient

from api.ask.application import AnswerAsk, ModelReply, ModelUnavailable
from api.ask.domain import AskError, DailyLimits, DailyUsage
from api.ask.fields_application import AnswerFields, MapFields
from api.ask.fields_domain import (
    DEFAULT_QUESTIONS,
    AnswerCommand,
    AnswerField,
    FieldImage,
    FieldLine,
    FieldPage,
    FieldSpot,
    MapCommand,
    compose_field_document,
    value_fits,
)
from api.ask.fields_schema import clean_field_map, clean_values
from api.ask.infrastructure.field_model import (
    FIELD_MODEL,
    MAP_PROMPT,
    FieldModelAdapter,
)
from api.ask.infrastructure.memory_spend import MemorySpend
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.tests.conftest import (
    DNI,
    FakeAnthropic,
    FakeClock,
    FakeGuards,
    FakeMetrics,
    FakeModel,
    FakeTracer,
    FixedUsage,
    tool_use,
)
from api.ask.wiring import get_answer_fields, get_map_fields
from api.main import create_app

HEADERS = {"X-Client-Id": "client-1"}

# Ficha ficticia con la estructura de una reserva corta: el titular impreso y la ficha vacía.
PAGES = [
    FieldPage(
        1,
        (
            FieldLine(740, "DOCUMENTO DE RESERVA Y CONDICIONES"),
            FieldLine(700, "Titular / explotador Lucía Ferrer Prado"),
            FieldLine(640, "2. FICHA PARTICULAR DE LA RESERVA"),
            FieldLine(610, "Huésped principal (nombre y apellidos)"),
            FieldLine(590, "Documento identificativo (DNI / NIE / pasaporte)"),
            FieldLine(570, "Entrada (dd / mm / aaaa a partir de las xx:xx h)"),
            FieldLine(550, "Precio por noche (€)"),
        ),
    )
]
SPOTS = [
    FieldSpot("cell:400:610", 1, "cell", "Huésped principal (nombre y apellidos)", "2. FICHA PARTICULAR DE LA RESERVA", 400, 605, 180, 14),
    FieldSpot("cell:400:590", 1, "cell", "Documento identificativo (DNI / NIE / pasaporte)", "2. FICHA PARTICULAR DE LA RESERVA", 400, 585, 180, 14),
    FieldSpot("cell:400:570", 1, "cell", "Entrada (dd / mm / aaaa a partir de las xx:xx h)", "2. FICHA PARTICULAR DE LA RESERVA", 400, 565, 180, 14),
    FieldSpot("cell:400:550", 1, "cell", "Precio por noche (€)", "2. FICHA PARTICULAR DE LA RESERVA", 400, 545, 180, 14),
]
MAP = {
    "parties": [{"role": "titular", "printed": True}, {"role": "huésped", "printed": False}],
    "me": "titular",
    "spots": [
        {"id": "cell:400:610", "owner": "other_party", "party": "huésped", "field": "name", "question": "¿Quién es el huésped?", "formula": None, "confidence": 0.95},
        {"id": "cell:400:590", "owner": "other_party", "party": "huésped", "field": "dni", "question": "¿Su DNI?", "formula": None, "confidence": 0.9},
        {"id": "cell:400:570", "owner": "booking", "party": None, "field": "datetime", "question": "¿Entrada?", "formula": None, "confidence": 0.9},
        {"id": "cell:400:550", "owner": "booking", "party": None, "field": "price", "question": "¿Precio por noche?", "formula": None, "confidence": 0.9},
    ],
}


class FakeFieldModel:
    def __init__(self, map_input=None, answer_input=None, error: Exception | None = None):
        self.map_input = MAP if map_input is None else map_input
        self.answer_input = answer_input or {"values": []}
        self.error = error
        self.documents: list[str] = []
        self.requests: list[str] = []

    def map_fields(self, document: str, images=()) -> ModelReply:
        self.documents.append(document)
        self.images = list(images)
        if self.error:
            raise self.error
        return ModelReply(
            tool_calls=[{"name": "map_fields", "input": self.map_input}],
            cost=0.02,
            model=FIELD_MODEL,
            input_tokens=3000,
            output_tokens=900,
        )

    def answer_fields(self, request: str) -> ModelReply:
        self.requests.append(request)
        if self.error:
            raise self.error
        return ModelReply(
            tool_calls=[{"name": "answer_fields", "input": self.answer_input}],
            cost=0.002,
            model=FIELD_MODEL,
        )


def meter(usage=None, spend=None, limits=None, guards=None, tracer=None):
    return AnswerAsk(
        guards or FakeGuards(),
        FakeModel(),
        usage or MemoryUsage(),
        tracer or FakeTracer(trace_id="t-1"),
        FakeMetrics(),
        FakeClock(),
        limits=limits,
        spend=spend,
        budget=10.0 if spend is not None else None,
    )


def map_command(spots=SPOTS) -> MapCommand:
    return MapCommand.create("client-1", "10.0.0.1", 2, PAGES, spots)


# Dominio


def test_command_rejects_repeated_or_out_of_range_spots():
    with pytest.raises(AskError):
        MapCommand.create("c", "ip", 1, PAGES, [SPOTS[0], SPOTS[0]])
    with pytest.raises(AskError):
        MapCommand.create("c", "ip", 1, PAGES, [FieldSpot("x", 3, "cell", "", "", 0, 0, 1, 1)])
    with pytest.raises(AskError):
        MapCommand.create("c", "ip", 1, PAGES, [])


def test_document_describes_where_each_value_goes():
    document = compose_field_document(map_command())
    assert "y=610 | Huésped principal (nombre y apellidos)" in document
    assert (
        "cell:400:610 | página 1 | celda de valor de la fila de tabla "
        "«Huésped principal (nombre y apellidos)»" in document
    )
    assert "título: 2. FICHA PARTICULAR DE LA RESERVA" in document


def test_prompt_explains_the_layouts():
    assert "tabla de dos columnas" in MAP_PROMPT
    assert "nunca en la etiqueta" in MAP_PROMPT


@pytest.mark.parametrize(
    ("field", "value", "fits"),
    [
        ("checkin", "23/12/2026", True),
        ("checkin", "23 de diciembre", False),
        ("datetime", "23/12/2026 16:00", True),
        ("nights", "4", True),
        ("nights", "cuatro", False),
        ("price", "90", True),
        ("price", "90,50", True),
        ("price", "Ana López", False),
        ("email", "ana@example.com", True),
        ("email", "Ana", False),
        ("phone", "600 111 222", True),
        ("name", "{{person_1}}", False),
        ("text", "Trabajo de temporada", True),
    ],
)
def test_value_fits_only_its_type(field, value, fits):
    assert value_fits(field, value) is fits


# Validación con Pydantic


def test_clean_map_drops_unknown_invalid_and_repeated_spots():
    raw = {
        **MAP,
        "spots": [
            *MAP["spots"],
            {"id": "cell:999:1", "owner": "me", "field": "name", "confidence": 1},
            {"id": "cell:400:610", "owner": "me", "field": "name", "confidence": 1},
            {"id": "cell:400:550", "owner": "nobody", "field": "price", "confidence": 1},
            {"id": "cell:400:550", "owner": "booking", "field": "price", "confidence": 3},
        ],
    }
    field_map, dropped = clean_field_map(raw, map_command().spot_ids)
    assert [s["id"] for s in field_map["spots"]] == [s["id"] for s in MAP["spots"]]
    assert sorted(d["reason"] for d in dropped) == [
        "invalid_spot",
        "invalid_spot",
        "unknown_spot",
        "unknown_spot",
    ]
    assert field_map["me"] == "titular"


def test_clean_map_replaces_questions_with_markers_or_too_long():
    raw = {
        "parties": [],
        "me": "nadie",
        "spots": [
            {**MAP["spots"][0], "question": "¿Es {{person_1}}?"},
            {**MAP["spots"][1], "question": "x" * 200},
        ],
    }
    field_map, _ = clean_field_map(raw, map_command().spot_ids)
    assert field_map["spots"][0]["question"] == DEFAULT_QUESTIONS["name"]
    assert field_map["spots"][1]["question"] == DEFAULT_QUESTIONS["dni"]
    assert field_map["me"] is None


def test_clean_map_of_garbage_is_empty():
    assert clean_field_map("nada", frozenset({"a"}))[0] == {"parties": [], "me": None, "spots": []}


def test_clean_values_keeps_only_values_of_their_type():
    values, dropped = clean_values(
        {
            "values": [
                {"id": "a", "value": "23/12/2026"},
                {"id": "b", "value": "noventa"},
                {"id": "z", "value": "1"},
                {"id": "a", "value": "24/12/2026"},
            ]
        },
        {"a": "checkin", "b": "price"},
    )
    assert values == [{"id": "a", "value": "23/12/2026"}]
    assert sorted(d["reason"] for d in dropped) == ["unknown_spot", "unknown_spot", "wrong_type"]


# Casos de uso


def test_map_masks_counts_one_request_and_traces():
    guards = FakeGuards()
    usage = MemoryUsage()
    tracer = FakeTracer(trace_id="t-1")
    model = FakeFieldModel()
    pages = [FieldPage(1, (FieldLine(700, f"Titular con DNI {DNI}"),))]
    command = MapCommand.create("client-1", "10.0.0.1", 1, pages, SPOTS)
    answer = MapFields(meter(usage=usage, guards=guards, tracer=tracer), model).answer(command)
    assert DNI not in model.documents[0]
    assert "{{dni_1}}" in model.documents[0]
    assert answer.model == FIELD_MODEL
    assert answer.trace_id == "t-1"
    assert len(answer.field_map["spots"]) == 4
    assert usage.find(date(2026, 12, 14), "client-1", "10.0.0.1").client == 1
    trace = tracer.traces[0]
    assert trace.request == "map_fields" and trace.route == "llm" and trace.cost == 0.02
    assert DNI not in trace.page_text


def test_map_stops_at_the_daily_limit_without_calling_the_model():
    model = FakeFieldModel()
    usage = FixedUsage(DailyUsage(client=50, ip=50, app=50))
    with pytest.raises(AskError) as error:
        MapFields(meter(usage=usage, limits=DailyLimits()), model).answer(map_command())
    assert error.value.code == "ACTIONS_LIMIT_REACHED"
    assert model.documents == []
    assert usage.recorded == []


def test_map_stops_when_the_budget_is_spent():
    spend = MemorySpend()
    spend.record(date(2026, 12, 1), 10.0)
    model = FakeFieldModel()
    with pytest.raises(AskError) as error:
        MapFields(meter(spend=spend), model).answer(map_command())
    assert error.value.code == "BUDGET_EXHAUSTED"
    assert model.documents == []


def test_map_records_spend():
    spend = MemorySpend()
    MapFields(meter(spend=spend), FakeFieldModel()).answer(map_command())
    assert spend.find(date(2026, 12, 1)).spent == pytest.approx(0.02)


def test_map_without_model_is_unavailable():
    with pytest.raises(ModelUnavailable):
        MapFields(meter(), None).answer(map_command())


def test_map_error_is_traced():
    tracer = FakeTracer()
    with pytest.raises(ModelUnavailable):
        MapFields(meter(tracer=tracer), FakeFieldModel(error=ModelUnavailable("x"))).answer(
            map_command()
        )
    assert tracer.traces[0].outcome == "error"


def test_answer_restores_what_the_person_typed_and_drops_wrong_types():
    model = FakeFieldModel(
        answer_input={
            "values": [
                {"id": "n", "value": "Ana López"},
                {"id": "d", "value": "{{dni_1}}"},
                {"id": "p", "value": "Ana"},
            ]
        }
    )
    command = AnswerCommand.create(
        "client-1",
        "10.0.0.1",
        f"Ana López, {DNI}, a 90 la noche",
        [
            AnswerField("n", "name", "Huésped", "¿Quién?"),
            AnswerField("d", "dni", "DNI", "¿DNI?"),
            AnswerField("p", "price", "Precio", "¿Precio?"),
        ],
        date(2026, 12, 14),
    )
    answer = AnswerFields(meter(), model).answer(command)
    assert DNI not in model.requests[0]
    assert answer.values == [{"id": "n", "value": "Ana López"}, {"id": "d", "value": DNI}]


# Router


class RouterSetup:
    def __init__(self, model=None, usage=None):
        self.meter = meter(usage=usage)
        self.model = model or FakeFieldModel()
        self.app = create_app()
        self.app.dependency_overrides[get_map_fields] = lambda: MapFields(self.meter, self.model)
        self.app.dependency_overrides[get_answer_fields] = lambda: AnswerFields(self.meter, self.model)
        self.client = TestClient(self.app)


def map_body():
    return {
        "page_count": 1,
        "pages": [{"page": 1, "lines": [{"y": line.y, "text": line.text} for line in PAGES[0].lines]}],
        "spots": [
            {"id": s.id, "page": 1, "kind": s.kind, "label": s.label, "heading": s.heading, "x": s.x, "y": s.y, "w": s.w, "h": s.h}
            for s in SPOTS
        ],
    }


def test_router_returns_the_map():
    setup = RouterSetup()
    response = setup.client.post("/api/fields/map", json=map_body(), headers=HEADERS)
    assert response.status_code == 200
    body = response.json()
    assert body["model"] == FIELD_MODEL
    assert body["map"]["me"] == "titular"
    assert [s["owner"] for s in body["map"]["spots"]] == ["other_party", "other_party", "booking", "booking"]


def test_router_rejects_bad_input():
    setup = RouterSetup()
    body = map_body()
    body["spots"][0]["kind"] = "free"
    assert setup.client.post("/api/fields/map", json=body, headers=HEADERS).status_code == 422
    body = map_body()
    body["spots"][0]["id"] = "<script>"
    assert setup.client.post("/api/fields/map", json=body, headers=HEADERS).status_code == 422
    assert setup.client.post("/api/fields/map", json=map_body()).status_code == 422


def test_router_says_429_at_the_limit():
    setup = RouterSetup(usage=FixedUsage(DailyUsage(client=50, ip=50, app=50)))
    response = setup.client.post("/api/fields/map", json=map_body(), headers=HEADERS)
    assert response.status_code == 429
    assert response.json()["error"] == "actions_limit_reached"


def test_router_without_key_is_503(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    setup = RouterSetup()
    setup.app.dependency_overrides[get_map_fields] = lambda: MapFields(setup.meter, None)
    response = setup.client.post("/api/fields/map", json=map_body(), headers=HEADERS)
    assert response.status_code == 503


def test_router_answer():
    setup = RouterSetup(model=FakeFieldModel(answer_input={"values": [{"id": "a", "value": "23/12/2026"}]}))
    response = setup.client.post(
        "/api/fields/answer",
        json={"answer": "el 23", "fields": [{"id": "a", "field": "checkin"}], "today": "2026-12-14"},
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert response.json()["values"] == [{"id": "a", "value": "23/12/2026"}]


# Adaptador


def test_adapter_uses_sonnet_with_a_request_any_current_claude_accepts():
    fake = FakeAnthropic([tool_use("map_fields", {**MAP, "me": "", "spots": [{**MAP["spots"][2], "party": "", "formula": "none"}]})])
    reply = FieldModelAdapter(fake).map_fields("doc")
    assert fake.kwargs["model"] == "claude-sonnet-5-5"
    assert fake.kwargs["tool_choice"] == {"type": "auto"}
    assert fake.kwargs["thinking"] == {"type": "between_tools"}
    assert fake.kwargs["tools"][0]["strict"] is True
    assert fake.kwargs["system"][0]["cache_control"] == {"type": "ephemeral"}
    spot = reply.tool_calls[0]["input"]["spots"][0]
    assert spot["party"] is None and spot["formula"] is None
    assert reply.tool_calls[0]["input"]["me"] is None
    # 1000 de entrada a 2 $/M y 200 de salida a 10 $/M.
    assert reply.cost == pytest.approx(0.004)


def test_adapter_refusal_is_unavailable():
    class Refusing(FakeAnthropic):
        def _create(self, **kwargs):
            return SimpleNamespace(content=[], usage=self.usage_fields, stop_reason="refusal")

    with pytest.raises(ModelUnavailable):
        FieldModelAdapter(Refusing()).map_fields("doc")


def test_adapter_maps_api_errors():
    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    error = anthropic.APIConnectionError(request=request)
    with pytest.raises(ModelUnavailable):
        FieldModelAdapter(FakeAnthropic(error=error)).answer_fields("x")
    with pytest.raises(ModelUnavailable):
        FieldModelAdapter(None).answer_fields("x")


JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="


def test_page_images_go_to_the_model_before_the_text():
    fake = FakeAnthropic([tool_use("map_fields", MAP)])
    FieldModelAdapter(fake).map_fields("doc", [FieldImage(1, "image/jpeg", JPEG)])
    content = fake.kwargs["messages"][0]["content"]
    assert content[0] == {"type": "text", "text": "[Imagen de la página 1]"}
    assert content[1]["type"] == "image" and content[1]["source"]["data"] == JPEG
    assert content[-1] == {"type": "text", "text": "doc"}


def test_only_real_small_images_of_the_document_are_taken():
    MapCommand.create("c", "ip", 1, PAGES, SPOTS, [FieldImage(1, "image/jpeg", JPEG)])
    for bad in [
        FieldImage(2, "image/jpeg", JPEG),
        FieldImage(1, "image/png", JPEG),
        FieldImage(1, "image/jpeg", "no es base64!"),
    ]:
        with pytest.raises(AskError):
            MapCommand.create("c", "ip", 1, PAGES, SPOTS, [bad])


def test_router_passes_the_images():
    setup = RouterSetup()
    body = {**map_body(), "images": [{"page": 1, "media_type": "image/jpeg", "data": JPEG}]}
    assert setup.client.post("/api/fields/map", json=body, headers=HEADERS).status_code == 200
    assert setup.model.images == [FieldImage(1, "image/jpeg", JPEG)]
