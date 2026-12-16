"""Al navegador vuelve la respuesta sin marcadores; la traza se queda enmascarada."""

from __future__ import annotations

from api.ask.application import ModelReply
from api.ask.domain import HIDDEN_VALUE, restore_markers, restore_text

from .conftest import DNI, FakeModel, command

NAME = "Pedro Gómez Ruiz"
ADDRESS = "Calle Mayor 5, 28013 Madrid"
MAPPING = {"{{dni_1}}": DNI, "{{person_1}}": NAME, "{{address_1}}": ADDRESS}


def test_tool_inputs_get_every_value_back():
    calls = [
        {
            "name": "replace_text",
            "input": {
                "find": "{{person_1}}",
                "replace": "{{dni_1}}",
                "tags": ["{{address_1}}"],
            },
        }
    ]
    out = restore_markers(calls, MAPPING, "cambia el nombre por el dni")
    assert out[0]["input"] == {"find": NAME, "replace": DNI, "tags": [ADDRESS]}
    assert calls[0]["input"]["find"] == "{{person_1}}"


def test_answer_gets_names_and_addresses_back():
    calls = [
        {"name": "answer", "input": {"text": "{{person_1}} vive en {{address_1}}"}}
    ]
    out = restore_markers(calls, MAPPING, "¿quién es el arrendador?")
    assert out[0]["input"]["text"] == f"{NAME} vive en {ADDRESS}"


def test_answer_hides_a_document_identifier_the_person_did_not_write():
    calls = [
        {"name": "answer", "input": {"text": "El DNI de {{person_1}} es {{dni_1}}"}},
        {"name": "ask_user", "input": {"question": "¿Es {{dni_1}}?"}},
    ]
    out = restore_markers(calls, MAPPING, "¿cuál es el DNI del arrendador?")
    assert out[0]["input"]["text"] == f"El DNI de {NAME} es {HIDDEN_VALUE}"
    assert out[1]["input"]["question"] == f"¿Es {HIDDEN_VALUE}?"
    assert DNI not in str(out)


def test_answer_shows_an_identifier_the_person_wrote():
    calls = [{"name": "answer", "input": {"text": "Sí, {{dni_1}} está en la página 1"}}]
    out = restore_markers(calls, MAPPING, f"¿sale el {DNI}?")
    assert out[0]["input"]["text"] == f"Sí, {DNI} está en la página 1"


def test_no_raw_marker_reaches_the_person():
    calls = [{"name": "answer", "input": {"text": "Es {{phone_3}}"}}]
    out = restore_markers(calls, MAPPING, "¿y el teléfono?")
    assert out[0]["input"]["text"] == f"Es {HIDDEN_VALUE}"


def test_markers_of_your_details_are_left_to_the_browser():
    # La web pone y quita sus propios marcadores (`{{name}}`, `{{dni}}`).
    calls = [
        {"name": "answer", "input": {"text": "Firmas como {{name}}"}},
        {"name": "set_detail", "input": {"value": "{{dni}}"}},
    ]
    assert restore_markers(calls, MAPPING, "¿cómo firmo?") == calls


def test_restore_text_leaves_unknown_markers():
    assert restore_text("{{dni_1}} y {{dni_2}}", {"{{dni_1}}": "X"}) == "X y {{dni_2}}"


def test_use_case_restores_the_answer_but_traces_masked(harness):
    reply = ModelReply(
        tool_calls=[
            {"name": "set_detail", "input": {"key": "id", "value": "{{dni_1}}"}},
            {"name": "answer", "input": {"text": "Tu DNI es {{dni_1}}"}},
        ]
    )
    h = harness(model=FakeModel(reply))
    answer = h.use_case.answer(command(f"pon mi dni {DNI}"))
    assert answer.tool_calls[0]["input"]["value"] == DNI
    assert answer.tool_calls[1]["input"]["text"] == f"Tu DNI es {DNI}"
    trace = h.tracer.traces[0]
    assert trace.valid_tool_calls[0]["input"]["value"] == "{{dni_1}}"
    assert trace.valid_tool_calls[1]["input"]["text"] == "Tu DNI es {{dni_1}}"
    assert trace.model_tool_calls[0]["input"]["value"] == "{{dni_1}}"


def test_use_case_hides_a_document_identifier_in_the_answer(harness):
    reply = ModelReply(
        tool_calls=[{"name": "answer", "input": {"text": "Es {{dni_1}}"}}]
    )
    h = harness(model=FakeModel(reply))
    answer = h.use_case.answer(command("¿cuál es el dni?", page_text=f"DNI {DNI}"))
    assert answer.tool_calls[0]["input"]["text"] == f"Es {HIDDEN_VALUE}"
    assert h.tracer.traces[0].page_text == "DNI {{dni_1}}"
