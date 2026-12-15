"""Compactación del documento: etiquetas cortas y marcas de página, con `pages` y `page_text`."""

from __future__ import annotations

from api.ask.domain import AskCommand, PageText, compact_document

HEADER = "ACME Corporation - Contrato de arrendamiento"


def test_compact_document_keeps_repeated_long_line_once():
    text = f"{HEADER}\na\n{HEADER}\nb\n{HEADER}\nc"
    assert compact_document(text).splitlines() == [HEADER, "a", "b", "c"]


def test_compact_document_keeps_short_labels_and_page_marks():
    marks = ["[Página 1]", "[Página 2 (actual)]", "Página 3", "Página 4 (actual)"]
    text = "\n".join(
        line for mark in marks for line in (mark, "Nombre:", "Nombre:", "Nombre:")
    )
    out = compact_document(text).splitlines()
    assert out.count("Nombre:") == 12
    assert [line for line in out if "Página" in line] == marks


def test_command_compacts_pages_and_page_text():
    noisy = f"{HEADER}\nhola   mundo\n\n\n\n{HEADER}\n{HEADER}\nfin"
    from_text = AskCommand.create("x", noisy, 1, "c", "ip")
    assert from_text.page_text.count(HEADER) == 1
    assert "hola mundo" in from_text.page_text
    assert "\n\n\n" not in from_text.page_text

    pages = [PageText(1, f"{HEADER}\nuno"), PageText(2, f"{HEADER}\ndos\n\n\n{HEADER}")]
    from_pages = AskCommand.create("x", "", 2, "c", "ip", pages=pages, current_page=2)
    assert from_pages.page_text.count(HEADER) == 1
    assert "[Página 2 (actual)]" in from_pages.page_text
    assert "[Página 1]" in from_pages.page_text
    assert from_pages.page_text.index(HEADER) < from_pages.page_text.index("uno")
