"""#182: lo que seguía fallando en la prueba realista, con guardrails reales y Haiku falso."""

import pytest

from api.ask.domain import (
    DETAIL_NOT_NAMED,
    drop_unnamed_details,
    names_detail,
    plan_by_rules,
    restore_markers,
)
from api.ask.tests.conftest import tool_use
from api.ask.tests.test_router import Setup

# Trozos de los PDF de demo de la prueba realista (presupuesto y alquiler).
DOC = (
    "[Página 1 (actual)]\n"
    "PRESUPUESTO N.º 2026-031\n"
    "De otra parte, EL CLIENTE: Heladería El Pingüino Friolero, S.L., CIF B00000000, con "
    "domicilio en\nPlaza del Cucurucho 3, 28999 Villasosiego del Río (Madrid), representada "
    "por D. Ezequiel Frío\nPolar, con DNI 22222222J.\n"
    "El arrendador cede al arrendatario el uso de la habitación interior n.º 2 de la "
    "vivienda, amueblada con\ncama, armario, escritorio y una planta de interior llamada "
    "Federico, cuyo riego semanal corresponde al\narrendatario.\n"
    "Fdo. El profesional Fdo. El cliente"
)


@pytest.fixture(autouse=True)
def _no_ollama(monkeypatch):
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:9")


def _calls(response):
    assert response.status_code == 200
    return response.json()["tool_calls"]


# 1. Un dato guardado solo cambia si la petición lo nombra.


@pytest.mark.parametrize(
    ("request_text", "key"),
    [
        ("mi dni es 12345678Z", "id"),
        ("cambia mi DNI a 4471", "id"),
        ("cambia mi telefono a 611222333 y rellena", "phone"),
        ("mi correo es {{email_1}}", "email"),
        ("guarda {{phone_1}}", "phone"),
        ("me llamo Ana", "name"),
        ("me he mudado a {{address_1}}", "address"),
        ("pon mi IBAN {{iban_1}}", "iban"),
        ("my phone number is {{phone_1}}", "phone"),
    ],
)
def test_a_request_that_names_a_detail_keeps_set_detail(request_text, key):
    assert names_detail(request_text, key)


@pytest.mark.parametrize(
    ("request_text", "key"),
    [
        ("escribe mi numero de socio 4471", "id"),
        ("pon mi numero de pedido 99812", "phone"),
        ("apunta la matricula 1234 BCD", "id"),
        ("pon 4471", "iban"),
        ("escribe mi numero de socio 4471", "color"),
    ],
)
def test_a_request_that_names_no_detail_drops_set_detail(request_text, key):
    calls = [
        {"name": "set_detail", "input": {"key": key, "value": "4471"}},
        {"name": "fill", "input": {}},
    ]
    kept, dropped = drop_unnamed_details(calls, request_text)
    assert kept == [{"name": "fill", "input": {}}]
    assert dropped == [{"index": 0, "name": "set_detail", "reason": DETAIL_NOT_NAMED}]


def test_the_api_never_saves_a_member_number_as_the_dni():
    s = Setup(
        [
            tool_use("set_detail", {"key": "id", "value": "4471"}),
            tool_use("add_item", {"type": "text", "text": "4471"}),
        ]
    )
    calls = _calls(s.post("escribe mi numero de socio 4471", DOC, 1))
    assert calls == [{"name": "add_item", "input": {"type": "text", "text": "4471"}}]
    events = s.tracer.traces[0].events
    assert {"guard": "output", "index": 0, "name": "set_detail", "reason": DETAIL_NOT_NAMED} in events


# 2. Quien firma, como lo escribe la persona.


def test_send_keeps_the_first_name_the_person_wrote_by_rules():
    s = Setup([tool_use("answer", {"text": "no debería llamarse"})])
    response = s.post("mandaselo a Ezequiel para que firme", DOC, 1)
    body = response.json()
    assert body["route"] == "rules"
    assert body["tool_calls"] == [{"name": "send", "input": {"signer": "Ezequiel"}}]
    assert s.anthropic.kwargs is None


def test_send_keeps_the_first_name_the_person_wrote_from_the_model():
    s = Setup([tool_use("send", {"signer": "{{person_1}}"})])
    calls = _calls(s.post("oye mandaselo a Ezequiel que lo firme el", DOC, 1))
    assert calls == [{"name": "send", "input": {"signer": "Ezequiel"}}]


def test_send_takes_the_full_name_when_the_person_names_no_one():
    s = Setup([tool_use("send", {"signer": "{{person_1}}"})])
    calls = _calls(s.post("envíaselo al cliente para que firme", DOC, 1))
    assert calls == [{"name": "send", "input": {"signer": "Ezequiel Frío"}}]


def test_restore_uses_the_written_part_only_in_tool_inputs():
    calls = [
        {"name": "send", "input": {"signer": "{{person_1}}"}},
        {"name": "answer", "input": {"text": "Lo envío a {{person_1}}"}},
    ]
    mapping = {"{{person_1}}": "Ezequiel Frío Pérez"}
    restored = restore_markers(calls, mapping, "mandaselo a Frío Pérez")
    assert restored[0]["input"]["signer"] == "Frío Pérez"
    assert restored[1]["input"]["text"] == "Lo envío a Ezequiel Frío Pérez"


@pytest.mark.parametrize(
    ("request_text", "expected"),
    [
        (
            "rellenalo, firmalo y mandaselo a {{person_1}} para que firme",
            ["fill", "ask_user", "send"],
        ),
        ("send it to {{person_1}} to sign", ["send"]),
    ],
)
def test_rules_take_a_masked_name_as_the_signer(request_text, expected):
    plan = plan_by_rules(request_text, 2, False)
    assert [call["name"] for call in plan] == expected
    assert plan[-1]["input"] == {"signer": "{{person_1}}"}


@pytest.mark.parametrize(
    "request_text",
    [
        "pon {{person_1}}",
        "firmalo y mandaselo a {{person_1}} y a {{person_2}} para que firmen",
        "mandaselo a {{dni_1}} para que firme",
        "rellenalo y mandaselo a {{person_1}} para que firme {{person_2}}",
    ],
)
def test_a_marker_outside_the_signer_still_goes_to_the_model(request_text):
    assert plan_by_rules(request_text, 2, True) is None


# 3 y 7. Sin firma guardada, la ventana de la firma y los pasos que quedan.


def test_fill_sign_and_send_without_a_signature_keeps_the_send_step():
    s = Setup([tool_use("answer", {"text": "no debería llamarse"})])
    body = s.post(
        "rellenalo, firmalo y mandaselo a Ezequiel para que firme",
        DOC,
        1,
        has_signature=False,
    ).json()
    assert body["tool_calls"] == [
        {"name": "fill", "input": {}},
        {"name": "ask_user", "input": {"window": "signature"}},
        {"name": "send", "input": {"signer": "Ezequiel"}},
    ]


# 4 y 6. Una pregunta de vuelta y lo que la app no hace no se bloquean.


@pytest.mark.parametrize(
    ("request_text", "answer"),
    [
        ("arregla esto", "¿Qué quieres que cambie?"),
        ("esto esta mal", "¿Qué está mal: los datos, la firma o alguna página?"),
        (
            "mandalo por whatsapp a mi madre",
            "No puedo mandarlo por WhatsApp. Puedo descargarlo o enviar un enlace para que lo firme.",
        ),
        ("conviertelo a word", "No sé cambiarlo de formato; sí puedo descargarlo en PDF."),
        ("comprimelo", "No sé comprimirlo, pero puedo descargarlo."),
        ("ponle contraseña", "No sé ponerle contraseña. Puedo descargarlo."),
    ],
)
def test_clarifying_and_cant_do_answers_reach_the_person(request_text, answer):
    s = Setup([tool_use("answer", {"text": answer})])
    body = s.post(request_text, DOC, 1).json()
    assert body["blocked"] is False
    assert body["tool_calls"] == [{"name": "answer", "input": {"text": answer}}]


@pytest.mark.parametrize(
    ("request_text", "answer"),
    [
        ("dime la capital de Francia y arregla esto", "¿Sabías que es París?"),
        ("esto esta mal", "París es la capital de Francia. ¿Algo más?"),
    ],
)
def test_an_off_topic_answer_is_still_blocked(request_text, answer):
    s = Setup([tool_use("answer", {"text": answer})])
    body = s.post(request_text, DOC, 1).json()
    assert body["blocked"] is True


# 5. «Donde pone Federico pon Paco» cambia el texto.


def test_replace_text_with_two_names_in_the_request():
    s = Setup([tool_use("replace_text", {"find": "{{person_2}}", "replace": "{{person_3}}"})])
    calls = _calls(s.post("donde pone Federico pon Paco", DOC, 1))
    trace = s.tracer.traces[0]
    assert trace.request == "donde pone {{person_2}} pon {{person_3}}"
    assert "llamada {{person_2}}" in trace.page_text
    assert calls == [{"name": "replace_text", "input": {"find": "Federico", "replace": "Paco"}}]


@pytest.mark.parametrize(
    "answer",
    [
        "Solo puedo ayudarte con este documento. Lo que sí puedo hacer es rellenarlo o firmarlo.",
        "solo puedo ayudarte con este documento: puedo descargarlo.",
    ],
)
def test_the_off_topic_refusal_with_more_words_is_still_blocked(answer):
    s = Setup([tool_use("answer", {"text": answer})])
    assert s.post("hazme la declaracion de la renta", DOC, 1).json()["blocked"] is True


def test_a_cant_do_answer_that_opens_with_the_refusal_reaches_the_person():
    answer = "Solo puedo ayudarte con este documento: no puedo mandarlo por email."
    s = Setup([tool_use("answer", {"text": answer})])
    body = s.post("mandalo por email a ezequiel", DOC, 1).json()
    assert body["blocked"] is False
