"""Restaurar en las entradas de las herramientas los datos que la persona escribió."""

from __future__ import annotations

from api.ask.application import ModelReply
from api.ask.domain import unmask_tool_inputs

from .conftest import DNI, FakeModel, command


def test_restores_markers_whose_value_is_in_the_request():
    calls = [
        {"name": "set_detail", "input": {"value": "{{dni_1}}", "tags": ["{{dni_1}}"]}}
    ]
    out = unmask_tool_inputs(calls, {"{{dni_1}}": DNI}, f"mi dni {DNI}")
    assert out[0]["input"] == {"value": DNI, "tags": [DNI]}
    assert calls[0]["input"]["value"] == "{{dni_1}}"


def test_keeps_markers_whose_value_is_only_in_the_document():
    calls = [{"name": "find_text", "input": {"text": "{{dni_1}}"}}]
    out = unmask_tool_inputs(calls, {"{{dni_1}}": DNI}, "busca el dni")
    assert out[0]["input"]["text"] == "{{dni_1}}"


def test_keeps_unknown_markers():
    calls = [{"name": "find_text", "input": {"text": "{{phone}}"}}]
    out = unmask_tool_inputs(calls, {"{{dni_1}}": DNI}, f"dni {DNI}")
    assert out[0]["input"]["text"] == "{{phone}}"


def test_answer_and_ask_user_stay_masked():
    calls = [
        {"name": "answer", "input": {"text": "{{dni_1}}"}},
        {"name": "ask_user", "input": {"question": "{{dni_1}}"}},
    ]
    assert unmask_tool_inputs(calls, {"{{dni_1}}": DNI}, f"dni {DNI}") == calls


def test_use_case_restores_inputs_but_traces_masked(harness):
    reply = ModelReply(
        tool_calls=[
            {"name": "set_detail", "input": {"value": "{{dni_1}}"}},
            {"name": "answer", "input": {"text": "{{dni_1}}"}},
        ]
    )
    h = harness(model=FakeModel(reply))
    answer = h.use_case.answer(command(f"pon mi dni {DNI}"))
    assert answer.tool_calls[0]["input"]["value"] == DNI
    assert answer.tool_calls[1]["input"]["text"] == "{{dni_1}}"
    trace = h.tracer.traces[0]
    assert trace.valid_tool_calls[0]["input"]["value"] == "{{dni_1}}"
    assert trace.model_tool_calls[0]["input"]["value"] == "{{dni_1}}"


def test_use_case_keeps_document_only_data_masked(harness):
    reply = ModelReply(
        tool_calls=[{"name": "find_text", "input": {"text": "{{dni_1}}"}}]
    )
    h = harness(model=FakeModel(reply))
    answer = h.use_case.answer(command("busca el dni", page_text=f"DNI {DNI}"))
    assert answer.tool_calls[0]["input"]["text"] == "{{dni_1}}"
