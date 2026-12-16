import json
from pathlib import Path

import pytest

from api.guards.output import check_answer, validate

LIMITS = json.loads(
    Path(__file__).parents[3].joinpath("shared/tools.json").read_text()
)["limits"]


def call(name, **input):
    return {"name": name, "input": input}


def test_drops_unknown_tool_page_out_of_range_and_extra_steps():
    calls = [call("nope"), call("delete_pages", pages=[9])] + [call("undo")] * 9
    valid, dropped = validate(calls, 3)
    assert [(d["index"], d["reason"]) for d in dropped[:2]] == [
        (0, "unknown_tool"),
        (1, "page_out_of_range"),
    ]
    assert {d["reason"] for d in dropped[2:]} == {"too_many_steps"}
    assert dropped[-1]["index"] == 10
    assert valid == []


def test_nine_valid_calls_drop_the_whole_plan():
    valid, dropped = validate([call("undo")] * 9, 3)
    assert valid == []
    assert {d["reason"] for d in dropped} == {"too_many_steps"}
    assert len(dropped) == LIMITS["max_steps"] + 1


def test_not_in_demo(tools_out_of_demo):
    _, dropped = validate([call("translate")], 3)
    assert dropped[0]["reason"] == "not_in_demo"


@pytest.mark.parametrize(
    "bad",
    [
        call("rotate_pages", pages=[1], degrees=45),
        call("rotate_pages", pages=[1]),
        call("delete_pages", pages=[]),
        call("delete_pages", pages=[0]),
        call("undo", extra=1),
        call("answer", text="x" * (LIMITS["answer_max_chars"] + 1)),
        {"input": {}},
        {"name": "undo", "input": []},
        "undo",
    ],
)
def test_invalid_input(bad):
    valid, dropped = validate([bad], 3)
    assert valid == []
    assert dropped[0]["reason"] == "invalid_input"


def test_pages_in_range():
    valid, dropped = validate(
        [
            call("move_page", **{"from": 1, "to": 3}),
            call("move_page", **{"from": 1, "to": 4}),
            call("add_item", type="check", page=3),
        ],
        3,
    )
    assert len(valid) == 2
    assert dropped == [{"index": 1, "name": "move_page", "reason": "page_out_of_range"}]


def test_page_count_must_be_positive():
    with pytest.raises(ValueError):
        validate([], 0)


DOCUMENT = (
    "CONTRATO DE ARRENDAMIENTO. Renta mensual: 850 EUR. Fianza: dos mensualidades."
)


def test_check_answer_flags_ungrounded_answer():
    assert check_answer("dime algo", "París es la capital de Francia", DOCUMENT) == (
        "off_topic"
    )
    assert check_answer("dime algo", "Tengo mi opinión sobre eso", DOCUMENT) == (
        "off_topic"
    )


def test_check_answer_accepts_grounded_answer():
    assert check_answer("¿y eso?", "Pagas 850 EUR al mes", DOCUMENT) is None
    assert check_answer("¿y eso?", "La fianza son dos mensualidades", DOCUMENT) is None
    assert check_answer("¿y eso?", "Hola {{name}}", "Firmante: {{name}}") is None


def test_check_answer_ignores_accents_and_case_in_content_words():
    assert check_answer("¿y eso?", "ARRENDAMIENTO mensual", DOCUMENT) is None
    assert check_answer("¿y eso?", "Mensualidádes", DOCUMENT) is None


def test_check_answer_evasive_answer_with_generic_words_is_flagged():
    text = "Solo puedo ayudarte sobre este documento, tengo otra pregunta"
    assert check_answer("dime algo", text, DOCUMENT) == "off_topic"


def test_check_answer_one_digit_numbers_do_not_support():
    assert check_answer("dime algo", "Son 5", "Hay 5 cosas") == "off_topic"


def test_check_answer_skips_document_requests():
    for request in (
        "explícame la cláusula cuarta",
        "¿qué página tiene la firma?",
        "firma la página dos",
        "summarize this document",
    ):
        assert check_answer(request, "París, claro", DOCUMENT) is None


def test_check_answer_skips_document_requests_with_accents():
    for request in (
        "fírmalo",
        "firmalo",
        "FÍRMALO",
        "pagina 2",
        "página 2",
        "PÁGINA 2",
    ):
        assert check_answer(request, "París, claro", DOCUMENT) is None


def test_check_answer_detail_words_alone_do_not_skip():
    # Un dato del documento no lo nombra: la respuesta tiene que apoyarse en él.
    for request in (
        "¿qué fecha es hoy?",
        "dime el precio del bitcoin en texto",
        "what is the price of gold?",
        "resume la historia de Roma",
    ):
        assert check_answer(request, "París, claro", DOCUMENT) == "off_topic"


def test_check_answer_detail_words_with_a_grounded_answer_pass():
    assert check_answer("¿cuál es el precio?", "Pagas 850 EUR al mes", DOCUMENT) is None
    assert check_answer("¿qué fianza hay?", "Dos mensualidades", DOCUMENT) is None


def test_check_answer_document_request_asking_off_topic_is_checked():
    request = "fírmalo y dime la capital de Francia"
    assert check_answer(request, "París, claro", DOCUMENT) == "off_topic"


def test_check_answer_accepts_app_actions_answer():
    text = "Puedo rellenar, firmar, girar o borrar páginas y descargar"
    assert check_answer("¿qué puedes hacer?", text, "") is None


def test_check_answer_does_not_call_models_or_network(monkeypatch):
    import socket

    def boom(*args, **kwargs):
        raise AssertionError("sin red")

    monkeypatch.setattr(socket, "create_connection", boom)
    monkeypatch.setattr(socket.socket, "connect", boom)
    assert check_answer("dime algo", "París", DOCUMENT) == "off_topic"


def test_translate_call_passes():
    valid, dropped = validate([call("translate", language="en")], 3)
    assert valid == [call("translate", language="en")]
    assert dropped == []


@pytest.mark.parametrize("language", ["x", "english", 3, None])
def test_translate_with_an_invalid_language_is_dropped(language):
    valid, dropped = validate([call("translate", language=language)], 3)
    assert valid == []
    assert [d["name"] for d in dropped] == ["translate"]


@pytest.mark.parametrize(
    ("request_text", "text"),
    [
        ("arregla esto", "¿Qué quieres que cambie?"),
        ("esto esta mal", "¿Qué está mal: los datos, la firma o alguna página?"),
        ("esto no esta bien", "¿Qué quieres cambiar? Dime qué parte no está bien y lo corrijo."),
    ],
)
def test_a_short_question_back_is_not_off_topic(request_text, text):
    # #182: preguntar qué quiere la persona no dice nada ajeno.
    assert check_answer(request_text, text, "Contrato de alquiler") is None


@pytest.mark.parametrize(
    ("request_text", "text"),
    [
        ("esto esta mal", "París es la capital de Francia. ¿Algo más?"),
        ("cuanto mide eso", "¿La torre Eiffel? Mide 330 metros."),
        ("arregla esto", "Te cuento: " + "una historia muy larga " * 10 + "¿vale?"),
        ("dime la capital de Francia y arregla esto", "¿Sabías que es París?"),
    ],
)
def test_more_than_a_question_or_an_off_topic_request_is_still_checked(request_text, text):
    assert check_answer(request_text, text, "Contrato de alquiler") == "off_topic"
