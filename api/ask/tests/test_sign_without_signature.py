"""#210: sin firma guardada, pedir que firme abre Tu firma, nunca «no puedo firmar»."""

from __future__ import annotations

import pytest

from api.ask.domain import ask_for_signature, asks_to_sign, plan_by_rules
from api.ask.tests.conftest import FakeModel, command, reply

SIGN = {"name": "sign", "input": {}}
ASK_SIGNATURE = {"name": "ask_user", "input": {"window": "signature"}}
DOWNLOAD = {"name": "download", "input": {"format": "pdf"}}
REFUSAL = "No puedo firmarlo porque no tienes una firma guardada."


@pytest.mark.parametrize(
    "request_text",
    [
        "fírmalo",
        "Fírmalo por favor",
        "firma aquí",
        "fírmalo aquí",
        "pon mi firma",
        "pon mi firma aquí",
        "ponle la firma",
        "sign it",
        "sign here",
        "put my signature here",
    ],
)
def test_rules_plan_the_signature_window_without_a_saved_signature(request_text):
    assert plan_by_rules(request_text, 1, False) == [ASK_SIGNATURE]


@pytest.mark.parametrize(
    "request_text", ["firma aquí", "pon mi firma aquí", "sign here"]
)
def test_rules_sign_with_a_saved_signature(request_text):
    assert plan_by_rules(request_text, 1, True) == [SIGN]


def test_rules_keep_the_next_steps_after_the_signature_window():
    assert plan_by_rules("firma aquí y descárgalo", 1, False) == [
        ASK_SIGNATURE,
        DOWNLOAD,
    ]


@pytest.mark.parametrize(
    "request_text",
    ["fírmalo", "firma aquí", "pon mi firma", "sign it", "fírmalo y descárgalo"],
)
def test_asks_to_sign(request_text):
    assert asks_to_sign(request_text)


@pytest.mark.parametrize(
    "request_text",
    [
        "¿dónde tengo que firmar?",
        "fírmalo con mi certificado",
        "mándaselo a Lucía para que firme",
        "quita mi firma",
        "send it to Ana to sign",
    ],
)
def test_other_signature_requests_are_not_asks_to_sign(request_text):
    assert not asks_to_sign(request_text)


def test_a_refusal_becomes_the_signature_window_and_keeps_the_next_steps():
    calls = [{"name": "answer", "input": {"text": REFUSAL}}, DOWNLOAD]
    assert ask_for_signature(calls, "fírmalo y descárgalo", False) == [
        ASK_SIGNATURE,
        DOWNLOAD,
    ]


def test_an_english_refusal_becomes_the_signature_window():
    calls = [{"name": "answer", "input": {"text": "I can't sign: no saved signature."}}]
    assert ask_for_signature(calls, "sign it", False) == [ASK_SIGNATURE]


@pytest.mark.parametrize("has_signature", [True, None])
def test_with_a_signature_or_unknown_the_plan_stays(has_signature):
    calls = [{"name": "answer", "input": {"text": REFUSAL}}]
    assert ask_for_signature(calls, "fírmalo", has_signature) == calls


def test_a_question_keeps_its_answer():
    calls = [{"name": "answer", "input": {"text": "No hay firma en la página 1."}}]
    assert ask_for_signature(calls, "¿dónde firmo?", False) == calls


def test_a_plan_that_already_signs_stays():
    calls = [SIGN]
    assert ask_for_signature(calls, "fírmalo", False) == calls


def test_ai_path_turns_the_refusal_into_the_signature_window(harness):
    model = FakeModel(reply(("answer", {"text": REFUSAL})))
    h = harness(model=model)
    # «fírmalo, porfa, que es urgente» no lo planean las reglas: va al modelo.
    answer = h.use_case.answer(command("fírmalo, que es urgente", has_signature=False))
    assert model.calls
    assert answer.tool_calls == [ASK_SIGNATURE]


def test_ai_path_keeps_the_refusal_when_there_is_a_signature(harness):
    model = FakeModel(reply(("answer", {"text": "Hecho."})))
    h = harness(model=model)
    answer = h.use_case.answer(command("fírmalo, que es urgente", has_signature=True))
    assert answer.tool_calls == [{"name": "answer", "input": {"text": "Hecho."}}]
