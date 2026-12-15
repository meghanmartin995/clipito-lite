"""Tope de la respuesta, de los pasos y chequeo de las peticiones mixtas (#90)."""

import json
from pathlib import Path

from api.guards.output import check_answer, validate

LIMITS = json.loads(
    Path(__file__).parents[3].joinpath("shared/tools.json").read_text()
)["limits"]
DOCUMENT = (
    "CONTRATO DE ARRENDAMIENTO. Renta mensual: 850 EUR. Fianza: dos mensualidades."
)


def answer(length: int) -> dict:
    return {"name": "answer", "input": {"text": "x" * length}}


def test_answer_of_600_chars_is_dropped():
    limit = LIMITS["answer_max_chars"]
    valid, dropped = validate([answer(limit)], 3)
    assert valid == []
    assert dropped == [{"index": 0, "name": "answer", "reason": "invalid_input"}]


def test_answer_under_600_chars_passes():
    valid, dropped = validate([answer(LIMITS["answer_max_chars"] - 1)], 3)
    assert len(valid) == 1
    assert dropped == []


def test_nine_steps_drop_the_whole_plan():
    calls = [{"name": "undo", "input": {}}] * (LIMITS["max_steps"] + 1)
    valid, dropped = validate(calls, 3)
    assert valid == []
    assert [d["index"] for d in dropped] == list(range(LIMITS["max_steps"] + 1))
    assert {d["reason"] for d in dropped} == {"too_many_steps"}


def test_eight_steps_still_pass():
    calls = [{"name": "undo", "input": {}}] * LIMITS["max_steps"]
    valid, dropped = validate(calls, 3)
    assert len(valid) == LIMITS["max_steps"]
    assert dropped == []


def test_too_many_steps_keep_their_own_reasons():
    calls = [{"name": "nope", "input": {}}] + [{"name": "undo", "input": {}}] * 8
    _, dropped = validate(calls, 3)
    assert dropped[0]["reason"] == "unknown_tool"
    assert {d["reason"] for d in dropped[1:]} == {"too_many_steps"}


def test_mixed_request_answer_is_checked():
    # Nombra una acción, pero pide algo ajeno: la respuesta ajena no pasa.
    request = "fírmalo y dime la capital de Francia"
    assert check_answer(request, "París", DOCUMENT) == "off_topic"
    assert check_answer(request, "La renta es de 850 EUR", DOCUMENT) is None


def test_document_request_without_foreign_ask_is_still_skipped():
    assert check_answer("fírmalo", "París, claro", DOCUMENT) is None
