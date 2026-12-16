"""Fallos de la caja con peticiones reales de producción (#212): duplicar páginas, documento
sin texto y la ruta de reglas sin enmascarar el documento."""

from __future__ import annotations

import pytest

from api.ask.domain import (
    CAPABILITIES_ANSWER_EN,
    CAPABILITIES_ANSWER_ES,
    NO_TEXT_MESSAGE,
    NOT_FOUND_MESSAGE,
    has_text,
    is_fixed_answer,
    not_found_answer,
    plan_by_rules,
)
from api.ask.tests.conftest import DNI, FakeGuards, FakeModel, command, reply
from api.guards import output


def _duplicate(pages: list[int], copies: int = 1) -> dict:
    extra = {"copies": copies} if copies > 1 else {}
    return {"name": "duplicate_pages", "input": {"pages": pages, **extra}}


@pytest.mark.parametrize(
    ("request_text", "page_count", "plan"),
    [
        ("duplica la página 2", 3, [_duplicate([2])]),
        ("duplica la 1 dos veces", 2, [_duplicate([1], 2)]),
        ("duplica la última", 3, [_duplicate([3])]),
        ("duplica esta página", 1, [_duplicate([1])]),
        ("duplicate this page", 1, [_duplicate([1])]),
        ("duplicate this page twice", 1, [_duplicate([1], 2)]),
        ("duplicate page 1 3 times", 2, [_duplicate([1], 3)]),
    ],
)
def test_duplicating_pages_goes_by_rules(request_text, page_count, plan):
    assert plan_by_rules(request_text, page_count, True, []) == plan


@pytest.mark.parametrize(
    ("request_text", "page_count"),
    [
        # La ruta no sabe cuál es la página actual de un documento de varias.
        ("duplica esta página", 3),
        ("duplica la página 5", 3),
        ("duplica la página 1 veinte veces", 2),
        # Con faltas o vaga, decide el modelo.
        ("dupliate this page", 1),
        ("Add two other pages with this same info", 1),
    ],
)
def test_unclear_duplicates_go_to_the_model(request_text, page_count):
    assert plan_by_rules(request_text, page_count, True, []) is None


def test_capabilities_answer_names_duplicating():
    assert "duplicar páginas" in CAPABILITIES_ANSWER_ES
    assert "duplicate pages" in CAPABILITIES_ANSWER_EN


def test_a_document_with_only_page_headings_has_no_text():
    assert has_text("[Página 1 (actual)]\n\n[Página 2]\n") is False
    assert has_text("") is False
    assert has_text("Página 1 (actual)\nRenta: 850 EUR") is True
    assert not_found_answer("[Página 1 (actual)]\n")["input"]["text"] == NO_TEXT_MESSAGE
    assert not_found_answer("Renta: 850 EUR")["input"]["text"] == NOT_FOUND_MESSAGE
    assert not_found_answer()["input"]["text"] == NOT_FOUND_MESSAGE
    assert is_fixed_answer(NO_TEXT_MESSAGE)


class QuoteGuards(FakeGuards):
    def check_quotes(self, request, evidence, document):
        return output.check_quotes(request, evidence, document)


def test_a_question_about_a_document_without_text_says_there_is_no_text(harness):
    """Producción, 16/12: «¿de qué trata este documento?» con un PDF sin texto. Haiku lo
    explicó bien y el control de citas lo cambió por «No lo encuentro en el documento»."""
    h = harness(
        guards=QuoteGuards(),
        model=FakeModel(
            reply(("answer", {"text": "El documento aparece vacío, no tiene texto."}))
        ),
    )
    answer = h.use_case.answer(
        command("¿de qué trata este documento?", page_text="", page_count=1)
    )
    assert answer.tool_calls == [{"name": "answer", "input": {"text": NO_TEXT_MESSAGE}}]


def test_a_rules_order_masks_only_the_request_and_traces_no_document(harness):
    h = harness(model=FakeModel(reply()))
    answer = h.use_case.answer(
        command("borra la página 2", page_text=f"DNI del arrendador: {DNI}")
    )
    assert answer.route == "rules"
    assert answer.tool_calls == [{"name": "delete_pages", "input": {"pages": [2]}}]
    assert h.guards.masked_inputs == ["borra la página 2"]
    assert h.model.calls == []
    assert h.tracer.traces[0].page_text == ""


@pytest.mark.parametrize(
    "request_text",
    [
        # Las respuestas pasan por los controles con el documento.
        "¿cuántas páginas tiene?",
        # El nombre de quien firma se enmascara mejor con el documento delante.
        "mándaselo a Ana para que lo firme",
    ],
)
def test_rules_plans_that_need_the_document_still_mask_it(harness, request_text):
    h = harness(model=FakeModel(reply()))
    h.use_case.answer(command(request_text, page_text=f"DNI: {DNI}"))
    # Primero la petición sola, para ver si la planean las reglas; después, todo junto.
    assert h.guards.masked_inputs[0] == request_text
    assert DNI in h.guards.masked_inputs[-1]
    assert "{{dni_1}}" in h.tracer.traces[0].page_text


def test_a_model_request_masks_request_and_document_together(harness):
    h = harness(model=FakeModel(reply(("answer", {"text": "Vale."}))))
    h.use_case.answer(command("¿qué dice la cláusula 3?", page_text=f"DNI: {DNI}"))
    assert len(h.guards.masked_inputs) == 1
    assert DNI in h.guards.masked_inputs[0]
