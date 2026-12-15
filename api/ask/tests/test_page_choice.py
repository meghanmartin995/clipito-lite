"""Qué páginas ve el modelo cuando la petición trae `pages` (#123)."""

from __future__ import annotations

import json
import random
from pathlib import Path

import pytest

from api.ask.domain import (
    MAX_DOCUMENT_CHARS,
    MAX_PAGES_SENT,
    SEND_STATUS_HEADING,
    AskCommand,
    PageText,
    choose_pages,
    compose_document,
    needs_whole_document,
)

LEASE = Path(__file__).parent / "fixtures" / "alquiler-10-paginas.json"


def _lease() -> list[PageText]:
    data = json.loads(LEASE.read_text(encoding="utf-8"))
    return [PageText(page["page"], page["text"]) for page in data["pages"]]


def _command(request: str, current_page: int | None = 1, pages=None) -> AskCommand:
    pages = _lease() if pages is None else pages
    return AskCommand.create(
        request, "", 10, "client-1", "10.0.0.1", pages=pages, current_page=current_page
    )


def test_lease_is_longer_than_todays_cut():
    whole = compose_document(_lease(), 1)
    assert len(whole) == MAX_DOCUMENT_CHARS
    assert "juzgados y tribunales" not in whole


@pytest.mark.parametrize(("current", "sent"), [(1, (1, 3)), (5, (1, 3, 5))])
def test_rent_question_on_ten_pages(current, sent):
    command = _command("¿Cuánto es la renta?", current)
    assert command.pages_sent == sent
    assert "[Página 3]" in command.extra_text
    assert "TERCERA. RENTA" in command.document_text
    for page in set(range(1, 11)) - set(sent):
        assert f"[Página {page}]" not in command.document_text


def test_current_and_first_always():
    command = _command("¿Puedo subarrendar una habitación?", current_page=7)
    assert command.page_text.startswith("[Página 7 (actual)]")
    assert "[Página 1]" in command.page_text
    assert command.extra_text.startswith("[Página 5]")
    assert command.pages_sent == (1, 5, 7)


def test_fixed_part_does_not_depend_on_the_request():
    first = _command("¿Cuánto es la renta?", 4)
    second = _command("¿Y cuánto es la fianza?", 4)
    assert first.page_text == second.page_text
    assert first.extra_text != second.extra_text


@pytest.mark.parametrize(
    ("request_text", "page"),
    [
        ("¿Dónde firmo?", 10),
        ("Fírmalo y pon la fecha", 10),
        ("Rellena el contrato con mis datos", 10),
        ("Cambia el número de cuenta", 3),
    ],
)
def test_actions_choose_pages_by_labels(request_text, page):
    choice = choose_pages(_lease(), 1, request_text)
    assert not choice.whole
    assert page in choice.chosen


@pytest.mark.parametrize(
    "request_text",
    [
        "Tradúcelo al inglés",
        "Translate it to Spanish",
        "Resúmelo en dos frases",
        "¿De qué trata?",
        "What is this document about?",
        "Revisa el contrato entero",
        "¿Hay algo raro aquí?",
    ],
)
def test_whole_document_cases(request_text):
    command = _command(request_text)
    assert command.page_text == compose_document(_lease(), 1)
    assert (command.extra_text, command.whole_text, command.pages_sent) == ("", "", ())


def test_small_documents_go_whole():
    four = _lease()[:4]
    assert choose_pages(four, 1, "¿Cuánto es la renta?").whole
    short = [PageText(n, f"Cláusula {n}. Renta de 950 EUR.") for n in range(1, 11)]
    assert choose_pages(short, 1, "¿Cuánto es la renta?").whole
    command = AskCommand.create(
        "¿Cuánto es la renta?", "", 4, "c", "ip", pages=four, current_page=2
    )
    assert command.page_text == compose_document(four, 2)


def test_needs_whole_document_words():
    assert needs_whole_document("¿De qué va esto?")
    assert needs_whole_document("pásalo al francés")
    assert not needs_whole_document("¿Cuánto es la renta?")
    assert not needs_whole_document("Pon mis iniciales en todas las páginas")


def test_cap():
    pages = [PageText(n, "Renta de 950 EUR. " * 400) for n in range(1, 11)]
    pages[0] = PageText(1, "Portada del contrato. " * 60)
    command = AskCommand.create(
        "«Renta de 950 EUR» y 950", "", 10, "c", "ip", pages=pages, current_page=1
    )
    assert len(command.pages_sent) <= MAX_PAGES_SENT
    assert len(command.document_text) <= MAX_DOCUMENT_CHARS
    # Una página elegida que no entra en el tope de caracteres no cuenta como enviada.
    for page in command.pages_sent:
        assert f"[Página {page}" in command.document_text
    choice = choose_pages(_lease(), 2, "«de cuenta del arrendatario» y «por escrito»")
    assert len(choice.fixed + choice.chosen) == MAX_PAGES_SENT


def test_deterministic():
    pages = _lease()
    shuffled = pages[:]
    random.Random(7).shuffle(shuffled)
    for request in ("¿Quién paga la comunidad?", "Rellena el contrato con mis datos"):
        assert choose_pages(pages, 3, request) == choose_pages(shuffled, 3, request)


def test_page_reference_and_numbers():
    assert choose_pages(_lease(), 1, "¿Qué dice la página 8?").chosen == (8,)
    assert 4 in choose_pages(_lease(), 1, "¿Qué pasa con los 1.900 euros?").chosen


def test_page_out_of_range_is_ignored():
    # CB-03: la referencia no elige nada; la pregunta sin pistas lleva el documento entero.
    assert choose_pages(_lease(), 1, "¿Qué dice la página 12?").whole


def test_first_sent_page_stands_for_page_one():
    # CB-01 y CB-02: sin la página 1 ni la actual en `pages`, la primera enviada hace de primera.
    pages = _lease()[2:]
    command = AskCommand.create(
        "¿Qué juzgados resuelven las controversias?",
        "",
        10,
        "c",
        "ip",
        pages=pages,
        current_page=1,
    )
    assert command.page_text.startswith("[Página 3]")
    assert command.pages_sent == (3, 9)


def test_empty_page_scores_nothing():
    pages = _lease()
    pages[4] = PageText(5, "")
    choice = choose_pages(pages, 1, "¿Puedo subarrendar una habitación?")
    assert 5 not in choice.chosen


def test_action_without_cues_sends_fixed_part_only():
    command = _command("Pon mis iniciales en todas las páginas")
    assert command.pages_sent == (1,)
    assert command.extra_text == ""
    assert command.whole_text == compose_document(_lease(), 1)


STATUS = "Estado del envío a firmar de este documento:\nEnviado a Laura.\nLaura aún no ha firmado."


def test_note_goes_after_the_pages():
    # #129: la web manda el estado del envío en `note` junto a `pages`.
    def lease_command(request: str) -> AskCommand:
        return AskCommand.create(
            request, "", 10, "c", "ip", pages=_lease(), current_page=1, note=STATUS
        )

    chosen = lease_command("¿Cuánto es la renta?")
    assert chosen.pages_sent == (1, 3)
    # Va al final de la parte fija, la que se guarda en caché, antes de las páginas elegidas.
    assert chosen.page_text.endswith(STATUS)
    assert STATUS not in chosen.extra_text
    assert STATUS not in chosen.whole_text
    assert len(chosen.document_text) <= MAX_DOCUMENT_CHARS
    whole = lease_command("Resúmelo")
    assert whole.page_text.endswith(STATUS)
    assert len(whole.page_text) == MAX_DOCUMENT_CHARS


def test_long_note_is_cut_and_pages_use_what_is_left():
    command = AskCommand.create(
        "Resúmelo", "", 10, "c", "ip", pages=_lease(), current_page=1, note="x" * 20_000
    )
    note = f"{SEND_STATUS_HEADING}\n{'x' * 20_000}"
    assert command.page_text == note[:MAX_DOCUMENT_CHARS]
