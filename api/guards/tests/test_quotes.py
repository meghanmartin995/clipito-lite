"""Guardrail 3 con citas: esquema de `evidence`, normalización, página y preguntas meta."""

from __future__ import annotations

import pytest

from api.guards.output import (
    META_QUESTIONS,
    QUOTE_MISSING,
    QUOTE_NOT_FOUND,
    SEND_STATUS,
    SEND_STATUS_HEADING,
    asks_about_content,
    check_quotes,
    find_quote,
    is_meta_question,
    normalize,
    validate,
)

LEASE = (
    "[Página 2 (actual)]\n"
    "Cláusula 2: la renta mensual es de 850 EUR, pagadera por adelan-\n"
    "tado antes del día 5 de cada mes.\n\n"
    "[Página 1]\n"
    "CONTRATO DE ARRENDAMIENTO. Arrendatario: {{name}}, DNI {{dni_1}}.\n\n"
    "[Página 3]\n"
    "Cláusula 4: el arrendatario no podrá subarrendar la vivienda."
)


def answer(evidence) -> dict:
    return {"name": "answer", "input": {"text": "Son 850 EUR", "evidence": evidence}}


# --- Esquema (escenario 9) ---


def test_evidence_schema():
    ok = [{"quote": "renta mensual", "page": 2}]
    assert validate([answer(ok)], 3) == ([answer(ok)], [])
    assert validate([answer(ok * 2)], 3)[1] == []
    assert validate([answer([])], 3)[1] == []
    assert validate([{"name": "answer", "input": {"text": "hola"}}], 3)[1] == []
    bad = {
        "three quotes": ok * 3,
        "extra key": [{"quote": "renta", "page": 2, "source": "x"}],
        "empty quote": [{"quote": "", "page": 2}],
        "long quote": [{"quote": "x" * 201, "page": 2}],
        "page as text": [{"quote": "renta", "page": "2"}],
        "no page": [{"quote": "renta"}],
        "not an object": ["renta"],
    }
    for name, evidence in bad.items():
        assert validate([answer(evidence)], 3)[1] == [
            {"index": 0, "name": "answer", "reason": "invalid_input"}
        ], name


@pytest.mark.parametrize("page", [0, 4])
def test_evidence_page_outside_the_document_is_dropped(page):
    _, dropped = validate([answer([{"quote": "renta mensual", "page": page}])], 3)
    reason = "invalid_input" if page == 0 else "page_out_of_range"
    assert dropped == [{"index": 0, "name": "answer", "reason": reason}]


# --- Normalización (escenario 7) ---


def test_normalize_whitespace_case_and_hyphens():
    assert normalize("  La  RENTA\nmensual ") == "la renta mensual"
    assert normalize("adelan­tado") == "adelantado"
    assert normalize("adelan-\n  tado") == "adelantado"
    assert normalize("franco-español") == "francoespañol"
    assert normalize("«dos» — “tres”") == '"dos" - "tres"'
    assert normalize("Firma: ________") == normalize("firma: __")
    assert normalize("ﬁanza") == "fianza"


def test_find_quote_normalizes():
    assert find_quote("la renta mensual es de 850 EUR", LEASE, 2) == 2
    assert find_quote("LA RENTA  MENSUAL\nES DE 850 eur", LEASE, 2) == 2
    assert find_quote("pagadera por adelantado antes del día 5", LEASE, 2) == 2
    assert find_quote("pagadera por adelan­tado", LEASE, 2) == 2
    assert find_quote("«…la renta mensual es de 850 EUR…»", LEASE, 2) == 2
    assert find_quote('"la renta mensual es de 850 EUR."', LEASE, 2) == 2


def test_find_quote_rejects_changed_or_short_quotes():
    assert find_quote("la renta mensual es de 900 EUR", LEASE, 2) is None
    assert find_quote("la renta anual es de 850 EUR", LEASE, 2) is None
    assert find_quote("renta", LEASE, 2) is None
    assert find_quote("…", LEASE, 2) is None


def test_find_quote_keeps_api_markers():
    assert find_quote("Arrendatario: {{name}}, DNI {{dni_1}}", LEASE, 1) == 1
    assert find_quote("Arrendatario: {{name}}, DNI 12345678Z", LEASE, 1) is None


# --- Página (escenario 8 y CB-04) ---


def test_quote_moves_to_the_page_where_it_is():
    assert find_quote("no podrá subarrendar la vivienda", LEASE, 1) == 3
    assert find_quote("no podrá subarrendar la vivienda", LEASE, 3) == 3


def test_quote_does_not_cross_pages():
    assert find_quote("de cada mes. CONTRATO DE ARRENDAMIENTO", LEASE, 2) is None


def test_web_page_marks_are_read_too():
    text = "Página 1\nObjeto del contrato.\n\nPágina 2 (actual)\nFianza de dos mensualidades."
    assert find_quote("fianza de dos mensualidades", text, 1) == 2


def test_document_without_page_marks_keeps_the_page_of_the_model():
    text = "Renta mensual: 850 EUR. Páginas: 4."
    assert find_quote("Renta mensual: 850 EUR", text, 3) == 3


# --- Preguntas meta y órdenes (escenarios 4 y 5) ---


@pytest.mark.parametrize(
    "request_text",
    [
        "¿Cuántas páginas tiene?",
        "cuantas hojas tiene el documento",
        "¿Qué número de páginas tiene?",
        "How many pages does it have?",
        "¿Qué puedes hacer?",
        "Dime qué sabes hacer",
        "¿En qué me puedes ayudar?",
        "ayuda",
        "What can you do?",
        "How does this work?",
    ],
)
def test_meta_questions_need_no_quote(request_text):
    assert is_meta_question(request_text)
    assert not asks_about_content(request_text)
    assert check_quotes(request_text, None, LEASE) == (None, [])


def test_meta_question_set_is_named():
    assert set(META_QUESTIONS) == {"page_count", "capabilities"}


@pytest.mark.parametrize(
    "request_text",
    [
        "Borra la página 7",
        "Arregla esto",
        "Fírmalo y descárgalo",
        "Envíaselo a Reformas Levante para que firmen",
        "Sign it",
    ],
)
def test_orders_need_no_quote(request_text):
    assert not asks_about_content(request_text)
    assert check_quotes(request_text, [], LEASE) == (None, [])


@pytest.mark.parametrize(
    "request_text",
    [
        "¿Cuánto es la renta?",
        "cuanto pago al mes",
        "Explícame la cláusula cuarta",
        "Resume el contrato",
        "Dime el DNI del arrendador",
        "How long does it last and when does it start?",
        "who is the landlord",
        "Is there a deposit",
    ],
)
def test_content_questions_need_a_quote(request_text):
    assert asks_about_content(request_text)
    assert check_quotes(request_text, None, LEASE) == (QUOTE_MISSING, [])
    assert check_quotes(request_text, [], LEASE) == (QUOTE_MISSING, [])


# --- check_quotes (escenarios 1 y 2) ---


def test_check_quotes_passes_and_returns_the_page_of_each_quote():
    evidence = [
        {"quote": "la renta mensual es de 850 EUR", "page": 1},
        {"quote": "no podrá subarrendar la vivienda", "page": 3},
    ]
    assert check_quotes("¿Cuánto es la renta?", evidence, LEASE) == (
        None,
        [
            {"quote": "la renta mensual es de 850 EUR", "page": 2},
            {"quote": "no podrá subarrendar la vivienda", "page": 3},
        ],
    )


def test_one_missing_quote_fails_the_answer():
    evidence = [
        {"quote": "la renta mensual es de 850 EUR", "page": 2},
        {"quote": "la fianza es de tres meses", "page": 2},
    ]
    assert check_quotes("¿Cuánto es la renta?", evidence, LEASE) == (
        QUOTE_NOT_FOUND,
        [],
    )


def test_quotes_of_a_meta_answer_are_checked_too():
    evidence = [{"quote": "el documento tiene 9 páginas", "page": 1}]
    assert check_quotes("¿Cuántas páginas tiene?", evidence, LEASE) == (
        QUOTE_NOT_FOUND,
        [],
    )


# #140: la nota del envío que la app pone detrás de las páginas no es una página.
SENT = (
    f"{LEASE}\n\n{SEND_STATUS_HEADING}\n"
    "Enviado a Laura el 15 de diciembre de 2026, a las 22:20.\n"
    "Laura aún no ha firmado."
)


def test_a_quote_of_the_send_note_has_no_page():
    assert find_quote("Laura aún no ha firmado.", SENT, 3) == SEND_STATUS
    assert check_quotes(
        "¿Ha firmado Laura?", [{"quote": "Laura aún no ha firmado.", "page": 3}], SENT
    ) == (
        None,
        [{"quote": "Laura aún no ha firmado.", "source": SEND_STATUS}],
    )


def test_the_send_note_is_not_part_of_the_last_page():
    assert find_quote("la vivienda. Estado del envío", SENT, 3) is None
    assert find_quote("no podrá subarrendar la vivienda", SENT, 3) == 3


def test_text_both_on_a_page_and_in_the_note_keeps_its_page():
    text = f"[Página 1]\nFirma Laura aún no ha firmado nada.\n\n{SEND_STATUS_HEADING}\nLaura aún no ha firmado."
    assert find_quote("Laura aún no ha firmado", text, 2) == 1


def test_pages_chosen_after_the_note_keep_their_number():
    text = f"[Página 1]\nObjeto.\n\n{SEND_STATUS_HEADING}\nLaura firmó.\n\n[Página 4]\nFianza de dos mensualidades."
    assert find_quote("fianza de dos mensualidades", text, 1) == 4
    assert find_quote("Laura firmó.", text, 4) == SEND_STATUS


def test_the_note_without_page_marks_is_still_apart():
    text = f"Texto del contrato.\n\n{SEND_STATUS_HEADING}\nLaura aún no ha firmado."
    assert find_quote("Laura aún no ha firmado", text, 1) == SEND_STATUS
    assert find_quote("Texto del contrato", text, 1) == 1
