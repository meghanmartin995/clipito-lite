"""Chequeo de tema de la salida con citas (#129): las citas cuentan como texto de la respuesta."""

from __future__ import annotations

from api.ask.domain import BLOCKED_MESSAGE, NOT_FOUND_MESSAGE
from api.ask.tests.conftest import FakeGuards, FakeModel, command, reply
from api.guards import output

TERMS = (
    "Página 1 (actual)\nSHORT-TERM ROOM AGREEMENT\nThe room is let for nine months, "
    "starting on the first day of March.\nDeposit: one month, returned at the end."
)


class OutputGuards(FakeGuards):
    """Dobles de siempre con el chequeo de tema y el de citas reales de `api/guards/output.py`."""

    def check_answer(self, request, text, document):
        self.answer_checks.append((request, text, document))
        return output.check_answer(request, text, document)

    def check_quotes(self, request, evidence, document):
        self.quote_checks.append((request, evidence, document))
        return output.check_quotes(request, evidence, document)


def _answer(harness, request: str, text: str, quote: str):
    evidence = [{"quote": quote, "page": 1}]
    h = harness(
        guards=OutputGuards(),
        model=FakeModel(reply(("answer", {"text": text, "evidence": evidence}))),
    )
    return h, h.use_case.answer(command(request, page_text=TERMS, page_count=1))


def test_quoted_answer_in_another_language_is_on_topic(harness):
    request = "For how many months is the room let?"
    text = "Dura nueve meses y empieza en marzo."
    quote = "let for nine months, starting on the first day of March"
    # Sin la cita, la respuesta no comparte palabras ni números con el documento.
    assert output.check_answer(request, text, TERMS) == "off_topic"
    h, answer = _answer(harness, request, text, quote)
    assert answer.blocked is False
    (call,) = answer.tool_calls
    assert call["input"]["text"] == text
    assert call["input"]["evidence"] == [{"quote": quote, "page": 1}]
    (checked,) = h.guards.answer_checks
    assert quote in checked[1]


def test_off_topic_answer_with_invented_quote_is_not_shown(harness):
    text = "La capital de Francia es París."
    _, answer = _answer(harness, "¿Qué dice del depósito?", text, text)
    assert answer.blocked is True
    assert answer.message == BLOCKED_MESSAGE
    assert answer.tool_calls == []


def test_on_topic_answer_with_invented_quote_becomes_not_found(harness):
    text = "El depósito es de dos meses."
    _, answer = _answer(harness, "¿Qué dice del depósito?", text, "Deposit: two months")
    assert answer.blocked is False
    assert answer.tool_calls == [
        {"name": "answer", "input": {"text": NOT_FOUND_MESSAGE}}
    ]
