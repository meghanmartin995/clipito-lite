"""Idioma del chat: si la persona escribe en inglés, el modelo responde y pregunta en inglés."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from api.ask.application import AnswerAsk, ModelReply
from api.ask.domain import AskCommand, AskError, plan_by_rules
from api.ask.fields_application import MapFields
from api.ask.fields_domain import MapCommand
from api.ask.infrastructure.anthropic_model import HaikuModel
from api.ask.infrastructure.fake_model import FakeModel as LoadTestModel
from api.ask.infrastructure.field_model import MAP_ENGLISH_NOTE, FieldModelAdapter
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.infrastructure.prompts import language_note
from api.ask.tests.conftest import (
    FakeAnthropic,
    FakeClock,
    FakeGuards,
    FakeMetrics,
    FakeTracer,
    tool_use,
)
from api.ask.tests.test_fields import PAGES, SPOTS, FakeFieldModel, map_body, meter
from api.ask.wiring import get_answer_ask, get_map_fields
from api.main import create_app

HEADERS = {"X-Client-Id": "client-1"}
DOCUMENT = "Contrato de arrendamiento. Arrendataria: ________ DNI: ________"


class EnglishModel:
    """Doble del modelo que responde en el idioma que recibe, como pide la nota."""

    prompt_version = "v1"

    def __init__(self) -> None:
        self.languages: list[str] = []

    def plan(self, request, page_text, page_count=1, has_signature=None, extra_text="", items=None, history=(), history_summary="", language=""):
        self.languages.append(language)
        text = "It is a lease. Lucía Gómez Pardo rents the flat." if language == "en" else "Es un contrato de arrendamiento."
        return ModelReply(tool_calls=[{"name": "answer", "input": {"text": text}}], model="claude-haiku-5-5", prompt_version="v1")


def use_case(model) -> AnswerAsk:
    return AnswerAsk(FakeGuards(), model, MemoryUsage(), FakeTracer(), FakeMetrics(), FakeClock())


def test_command_keeps_the_chat_language_and_refuses_others():
    command = AskCommand.create("what is this?", DOCUMENT, 1, "c", "ip", language="en")
    assert command.language == "en"
    assert AskCommand.create("¿qué es?", DOCUMENT, 1, "c", "ip").language == ""
    with pytest.raises(AskError):
        AskCommand.create("qu'est-ce que c'est ?", DOCUMENT, 1, "c", "ip", language="fr")


def test_english_chat_gets_an_english_answer():
    model = EnglishModel()
    answer = use_case(model).answer(AskCommand.create("what is this document about?", DOCUMENT, 1, "c", "ip", language="en"))
    assert model.languages == ["en"]
    assert answer.tool_calls[0]["input"]["text"].startswith("It is a lease")


def test_without_language_the_model_gets_no_language_argument():
    calls = []

    class OldModel:
        prompt_version = "v1"

        def plan(self, request, page_text, page_count=1, has_signature=None, extra_text="", items=None, history=(), history_summary=""):
            calls.append(request)
            return ModelReply(tool_calls=[{"name": "answer", "input": {"text": "Es un contrato."}}])

    use_case(OldModel()).answer(AskCommand.create("¿de qué va?", DOCUMENT, 1, "c", "ip"))
    assert calls == ["¿de qué va?"]


def test_router_passes_lang_to_the_model():
    model = EnglishModel()
    app = create_app()
    app.dependency_overrides[get_answer_ask] = lambda: use_case(model)
    response = TestClient(app).post(
        "/api/ask",
        json={"request": "what does it say about the deposit?", "page_text": DOCUMENT, "page_count": 1, "lang": "en"},
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert model.languages == ["en"]
    assert response.json()["tool_calls"][0]["input"]["text"].startswith("It is a lease")
    bad = TestClient(app).post("/api/ask", json={"request": "x", "page_text": DOCUMENT, "page_count": 1, "lang": "fr"}, headers=HEADERS)
    assert bad.status_code == 422


def test_rules_route_answers_english_commands_without_the_model():
    model = EnglishModel()
    answer = use_case(model).answer(AskCommand.create("fill it in and sign it", DOCUMENT, 1, "c", "ip", has_signature=True, language="en"))
    assert [call["name"] for call in answer.tool_calls] == ["fill", "sign"]
    assert model.languages == []


def test_haiku_puts_the_language_note_last_and_keeps_the_cache():
    client = FakeAnthropic([tool_use("answer", {"text": "It is a lease."})])
    HaikuModel(client).plan("what is this?", DOCUMENT, 1, language="en")
    (message,) = client.kwargs["messages"]
    *_, request, note = message["content"]
    assert request == {"type": "text", "text": "what is this?"}
    assert note == {"type": "text", "text": language_note("en")}
    assert "English" in note["text"]
    # el prompt de sistema no cambia: la caché se sigue leyendo
    spanish = FakeAnthropic([tool_use("answer", {"text": "Es un contrato."})])
    HaikuModel(spanish).plan("¿qué es?", DOCUMENT, 1)
    assert client.kwargs["system"] == spanish.kwargs["system"]
    assert json.dumps(client.kwargs).count("cache_control") == json.dumps(spanish.kwargs).count("cache_control")
    assert spanish.kwargs["messages"][0]["content"][-1] == {"type": "text", "text": "¿qué es?"}


def test_language_note_is_empty_for_unknown_or_missing_languages():
    assert language_note("") == ""
    assert language_note("fr") == ""
    assert "Spanish" in language_note("es")


def test_load_test_model_accepts_the_language():
    assert LoadTestModel().plan("fill it in", DOCUMENT, 1, language="en").tool_calls


def test_map_command_reads_english_and_drops_spanish():
    assert MapCommand.create("c", "ip", 2, PAGES, SPOTS, language="en").language == "en"
    assert MapCommand.create("c", "ip", 2, PAGES, SPOTS, language="es").language == ""
    with pytest.raises(AskError):
        MapCommand.create("c", "ip", 2, PAGES, SPOTS, language="de")


def test_field_model_asks_its_questions_in_english_after_the_document():
    client = FakeAnthropic([tool_use("map_fields", {"parties": [], "me": "", "spots": []})])
    FieldModelAdapter(client).map_fields("<document>texto</document>", language="en")
    content = client.kwargs["messages"][0]["content"]
    assert content[-2] == {"type": "text", "text": "<document>texto</document>"}
    assert content[-1] == {"type": "text", "text": MAP_ENGLISH_NOTE}
    spanish = FakeAnthropic([tool_use("map_fields", {"parties": [], "me": "", "spots": []})])
    FieldModelAdapter(spanish).map_fields("<document>texto</document>")
    assert spanish.kwargs["messages"][0]["content"] == [{"type": "text", "text": "<document>texto</document>"}]
    assert client.kwargs["system"] == spanish.kwargs["system"]


def test_map_router_passes_lang_to_the_field_model():
    languages = []

    class EnglishFields(FakeFieldModel):
        def map_fields(self, document, images=(), language=""):
            languages.append(language)
            return super().map_fields(document, images)

    app = create_app()
    app.dependency_overrides[get_map_fields] = lambda: MapFields(meter(), EnglishFields())
    client = TestClient(app)
    assert client.post("/api/fields/map", json={**map_body(), "lang": "en"}, headers=HEADERS).status_code == 200
    assert client.post("/api/fields/map", json=map_body(), headers=HEADERS).status_code == 200
    assert languages == ["en", ""]


@pytest.mark.parametrize(
    ("request_text", "names"),
    [
        ("fill this in for me", ["fill"]),
        ("fill in this form", ["fill"]),
        ("can you fill this in for me", ["fill"]),
        ("complete this form for me", ["fill"]),
        ("sign this", ["sign"]),
        ("send it to sign", ["send"]),
        ("now download it", ["download"]),
        ("fill this in and sign it", ["fill", "sign"]),
    ],
)
def test_english_commands_plan_by_rules(request_text, names):
    plan = plan_by_rules(request_text, 3, True)
    assert plan is not None
    assert [call["name"] for call in plan] == names
