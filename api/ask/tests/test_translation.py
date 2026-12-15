"""Traducción de la copia de lectura: encabezados de página y marcadores (#127)."""

import re
from pathlib import Path

from api.ask.domain import (
    HIDDEN_VALUE,
    PageText,
    compose_document,
    restore_translation,
    translation_source,
)
from api.ask.infrastructure.prompts import PROMPT_TRANSLATE
from api.ask.tests.conftest import DNI, FakeModel, FakeTranslator, command, reply

ROOT = Path(__file__).parents[3]


def test_translation_source_drops_the_current_mark_and_keeps_bracketed_headings():
    text = compose_document(
        [PageText(1, "uno"), PageText(2, "dos"), PageText(3, "tres")], 2
    )
    assert "[Página 2 (actual)]" in text
    source = translation_source(text)
    assert "(actual)" not in source
    assert re.findall(r"^\[Página (\d)\]$", source, re.MULTILINE) == ["2", "1", "3"]


def test_translation_source_brackets_bare_headings_and_leaves_other_lines():
    text = "Página 1 (actual)\nPágina 1 de 3\nArtículo 5\n\nPágina 2\ndos"
    assert translation_source(text) == (
        "[Página 1]\nPágina 1 de 3\nArtículo 5\n\n[Página 2]\ndos"
    )


def test_prompt_asks_to_keep_the_page_headings_untranslated():
    assert "[Página N]" in PROMPT_TRANSLATE
    assert "sin traducirlos" in PROMPT_TRANSLATE


def test_the_web_writes_the_same_page_heading_as_the_api():
    service = (ROOT / "web/src/ask/service.js").read_text("utf-8")
    assert "`[Página ${n}${current ? ' (actual)' : ''}]`" in service
    assert compose_document([PageText(4, "x")], 4).startswith("[Página 4 (actual)]")


def test_restore_translation_gives_back_loose_markers_and_hides_unknown_ones():
    mapping = {"{{dni_1}}": DNI, "{{name_2}}": "Remedios Gil"}
    text = "ID {{dni_1}}, {{ DNI_1 }}, {{Name_2}}, {{dni_9}} and {{name}}"
    restored = restore_translation(text, mapping)
    assert restored == f"ID {DNI}, {DNI}, Remedios Gil, {HIDDEN_VALUE} and {{{{name}}}}"


def test_the_translation_sent_back_has_no_api_markers_and_bracketed_headings(harness):
    translator = FakeTranslator(text="[Page 1]\nID {{dni_1}} and {{dni_7}}")
    h = harness(
        translator=translator,
        model=FakeModel(reply(("translate", {"language": "en"}))),
    )
    answer = h.use_case.answer(
        command(
            "traduce",
            page_text=f"[Página 1 (actual)]\nDNI {DNI}",
            translate_on_server=True,
        )
    )
    text, _ = translator.calls[0]
    assert text.startswith("[Página 1]\n")
    assert "(actual)" not in text
    assert answer.translation["text"] == f"[Page 1]\nID {DNI} and {HIDDEN_VALUE}"
    assert not re.search(r"\{\{\w+_\d+\}\}", answer.translation["text"])
