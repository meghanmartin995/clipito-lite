"""Guardrail 3 con citas en el caso de uso: sustitución, evento, métrica y respuestas fijas."""

from __future__ import annotations

import pytest

from api.ask.domain import (
    BLOCKED_MESSAGE,
    NOT_FOUND_MESSAGE,
    PRIVATE_DATA_MESSAGE,
    TOO_MANY_STEPS_MESSAGE,
    AskCommand,
    is_fixed_answer,
    not_found_answer,
)
from api.ask.tests.conftest import DNI, FakeGuards, FakeModel, command, reply
from api.guards import output

LEASE = "Página 1\nArrendatario con DNI {dni}.\n\nPágina 2 (actual)\nRenta mensual: 850 EUR, por adelantado."


class QuoteGuards(FakeGuards):
    """Dobles de siempre con el comprobador de citas real de `api/guards/output.py`."""

    def check_quotes(self, request, evidence, document):
        self.quote_checks.append((request, evidence, document))
        return output.check_quotes(request, evidence, document)


def run(harness, request: str, *calls: tuple[str, dict], page_text: str = LEASE):
    h = harness(guards=QuoteGuards(), model=FakeModel(reply(*calls)))
    answer = h.use_case.answer(
        command(request, page_text=page_text.format(dni=DNI), page_count=2)
    )
    return h, answer


def test_valid_quote_passes_with_its_page(harness):
    evidence = [{"quote": "Renta mensual: 850 EUR", "page": 1}]
    h, answer = run(
        harness,
        "¿Cuánto es la renta?",
        ("answer", {"text": "Son 850 EUR al mes.", "evidence": evidence}),
    )
    assert answer.blocked is False
    assert answer.tool_calls == [
        {
            "name": "answer",
            "input": {
                "text": "Son 850 EUR al mes.",
                "evidence": [{"quote": "Renta mensual: 850 EUR", "page": 2}],
            },
        }
    ]
    assert h.metrics.guard_events == []
    assert h.tracer.traces[0].events == []
    assert h.tracer.traces[0].outcome == "ok"


def test_quote_not_in_document_becomes_not_found(harness):
    evidence = [{"quote": "Renta mensual: 900 EUR", "page": 2}]
    h, answer = run(
        harness,
        "¿Cuánto es la renta?",
        ("answer", {"text": "Son 900 EUR al mes.", "evidence": evidence}),
    )
    assert answer.blocked is False
    assert answer.message is None
    assert answer.tool_calls == [not_found_answer()]
    assert answer.tool_calls[0]["input"] == {"text": NOT_FOUND_MESSAGE}
    assert h.metrics.guard_events == [("output", "quote_not_found")]
    trace = h.tracer.traces[0]
    assert trace.events == [
        {"guard": "output", "reason": "quote_not_found", "index": 0, "name": "answer"}
    ]
    assert trace.valid_tool_calls == [not_found_answer()]
    assert trace.outcome == "ok"


def test_content_question_without_quote_becomes_not_found(harness):
    h, answer = run(
        harness, "¿Cuánto es la renta?", ("answer", {"text": "Son 850 EUR al mes."})
    )
    assert answer.tool_calls == [not_found_answer()]
    assert h.metrics.guard_events == [("output", "quote_missing")]
    assert h.tracer.traces[0].events[-1]["reason"] == "quote_missing"


def test_quote_with_an_api_marker_is_checked_masked(harness):
    evidence = [{"quote": "Arrendatario con DNI {{dni_1}}", "page": 1}]
    h, answer = run(
        harness,
        "¿Qué DNI tengo en el contrato?",
        ("answer", {"text": "Tu DNI es {{dni_1}}.", "evidence": evidence}),
    )
    # La respuesta enseña la cita como enseña el texto: el DNI del documento, oculto.
    assert answer.tool_calls[0]["input"]["evidence"] == [
        {"quote": "Arrendatario con DNI •••", "page": 1}
    ]
    _, _, document = h.guards.quote_checks[0]
    assert DNI not in document
    assert "{{dni_1}}" in document


@pytest.mark.parametrize(
    "request_text",
    # Meta preguntas que la ruta de reglas no responde (#151): llegan al modelo.
    ["Dime el número de páginas", "¿Cómo funciona esto?", "Borra la página 7"],
)
def test_meta_questions_and_orders_keep_their_answer(harness, request_text):
    text = "El documento tiene 2 páginas."
    h, answer = run(harness, request_text, ("answer", {"text": text}))
    assert answer.tool_calls == [{"name": "answer", "input": {"text": text}}]
    assert h.metrics.guard_events == []


@pytest.mark.parametrize(
    "text",
    [NOT_FOUND_MESSAGE, f"{PRIVATE_DATA_MESSAGE}.", TOO_MANY_STEPS_MESSAGE],
)
def test_fixed_answers_skip_the_quote_check(harness, text):
    evidence = [{"quote": "una cita inventada del documento", "page": 1}]
    h, answer = run(
        harness,
        "¿Cuál es el DNI del arrendador?",
        ("answer", {"text": text, "evidence": evidence}),
    )
    assert answer.tool_calls == [{"name": "answer", "input": {"text": text}}]
    assert h.guards.quote_checks == []
    assert h.metrics.guard_events == []


def test_every_answer_is_checked_and_actions_stay(harness):
    good = [{"quote": "Renta mensual: 850 EUR", "page": 2}]
    bad = [{"quote": "Renta anual: 850 EUR", "page": 2}]
    h, answer = run(
        harness,
        "¿Cuánto es la renta? y fírmalo",
        ("answer", {"text": "Son 850 EUR.", "evidence": good}),
        ("sign", {}),
        ("answer", {"text": "Al año.", "evidence": bad}),
    )
    assert [c["name"] for c in answer.tool_calls] == ["answer", "sign", "answer"]
    assert answer.tool_calls[0]["input"]["evidence"] == good
    assert answer.tool_calls[2] == not_found_answer()
    assert h.tracer.traces[0].events == [
        {"guard": "output", "reason": "quote_not_found", "index": 2, "name": "answer"}
    ]


def test_off_topic_answer_is_still_blocked_first(harness):
    guards = QuoteGuards()
    guards.answer_verdict = "off_topic"
    h = harness(
        guards=guards,
        model=FakeModel(reply(("answer", {"text": "París es la capital."}))),
    )
    answer = h.use_case.answer(command("¿Cuál es la capital?", page_text="Renta"))
    assert answer.blocked is True
    assert answer.message == BLOCKED_MESSAGE
    assert guards.quote_checks == []


def test_fixed_answers_are_recognised_without_case_or_final_stop():
    assert is_fixed_answer("no lo encuentro en el documento.")
    assert is_fixed_answer(BLOCKED_MESSAGE)
    assert not is_fixed_answer("No lo encuentro en la página 2")


def test_a_quote_of_the_send_note_comes_back_as_the_send_status_without_a_page(harness):
    # #140: «¿Ha firmado Laura?» cita la nota del envío; la cita no lleva «pág. N».
    note = "Estado del envío a firmar de este documento:\nEnviado a Laura.\nLaura aún no ha firmado."
    h = harness(
        guards=QuoteGuards(),
        model=FakeModel(
            reply(
                (
                    "answer",
                    {
                        "text": "Todavía no.",
                        "evidence": [{"quote": "Laura aún no ha firmado.", "page": 2}],
                    },
                ),
            )
        ),
    )
    cmd = AskCommand.create(
        "¿Ha firmado Laura?", LEASE.format(dni=DNI), 2, "c", "ip", note=note
    )
    answer = h.use_case.answer(cmd)
    assert answer.tool_calls == [
        {
            "name": "answer",
            "input": {
                "text": "Todavía no.",
                "evidence": [
                    {"quote": "Laura aún no ha firmado.", "source": "send_status"}
                ],
            },
        }
    ]
    assert h.metrics.guard_events == []
