"""Lo que la persona añadió (#169): `items`, su resumen para el modelo y las órdenes de quitar."""

from __future__ import annotations

import pytest

from api.ask.domain import AddedItem, AskCommand, AskError, plan_by_rules
from api.ask.infrastructure.prompts import added_block
from api.ask.tests.conftest import FakeModel, command, reply, tool_use
from api.ask.tests.test_router import Setup

SIG = AddedItem("signature", 1, "k1")
DATE = AddedItem("date", 2, "k2", "16/12/2026")
INI_1 = AddedItem("initials", 1, "k3")
INI_2 = AddedItem("initials", 2, "k4")
ITEMS = (SIG, DATE, INI_1, INI_2)


def _remove(**args):
    return [{"name": "remove_items", "input": {**args}}]


@pytest.mark.parametrize(
    ("request_text", "plan"),
    [
        ("quita mi firma", _remove(type="signature", which="all")),
        ("Quita mi firma", _remove(type="signature", which="all")),
        ("quítame la firma porfa", _remove(type="signature", which="all")),
        ("borra la firma", _remove(type="signature", which="all")),
        ("elimina mi firma", _remove(type="signature", which="all")),
        ("Elimina la fecha", _remove(type="date", which="all")),
        ("quita la fecha", _remove(type="date", which="all")),
        ("borra la fecha que he puesto", _remove(type="date", which="all")),
        ("borra la fecha de la página 2", _remove(type="date", page=2, which="all")),
        ("borra la firma de la pagina 1", _remove(type="signature", page=1, which="all")),
        ("quita las iniciales", _remove(type="initials", which="all")),
        ("quita mis iniciales de todas las paginas", _remove(type="initials", which="all")),
        ("quita las iniciales de la primera página", _remove(type="initials", page=1, which="all")),
        ("quita todo lo que he puesto", _remove(which="all")),
        ("quita todo lo que he añadido", _remove(which="all")),
        ("remove my signature", _remove(type="signature", which="all")),
        ("Remove the date", _remove(type="date", which="all")),
        ("remove everything I added", _remove(which="all")),
    ],
)
def test_clear_remove_orders_are_resolved_without_the_model(request_text, plan):
    assert plan_by_rules(request_text, 2, None, ITEMS) == plan


def test_remove_orders_work_with_a_web_that_does_not_send_items():
    assert plan_by_rules("quita mi firma", 2) == _remove(type="signature", which="all")


@pytest.mark.parametrize(
    "request_text",
    [
        "quita el sello",  # no hay sello
        "borra la firma de la página 2",  # la firma está en la 1
        "quita la marca",
        "no quites mi firma",
        "quita eso",
        "quita la fecha y la firma",
        "quita la firma de la página 9",
    ],
)
def test_remove_orders_without_a_match_go_to_the_model(request_text):
    assert plan_by_rules(request_text, 2, None, ITEMS) is None


def test_removing_everything_with_nothing_added_goes_to_the_model():
    assert plan_by_rules("quita todo lo que he puesto", 2, None, ()) is None


def test_removing_a_page_is_still_deleting_a_page():
    assert plan_by_rules("quita la página 2", 2, None, ITEMS) == [
        {"name": "delete_pages", "input": {"pages": [2]}}
    ]


def test_remove_and_sign_again_in_one_request():
    assert plan_by_rules("quita mi firma y firma", 2, True, ITEMS) == [
        *_remove(type="signature", which="all"),
        {"name": "sign", "input": {}},
    ]


def test_items_are_checked_against_the_document():
    with pytest.raises(AskError):
        AskCommand.create("x", "t", 2, "c", "ip", items=[AddedItem("signature", 3, "k")])
    with pytest.raises(AskError):
        AskCommand.create("x", "t", 2, "c", "ip", items=[AddedItem("photo", 1, "k")])
    with pytest.raises(AskError):
        AskCommand.create("x", "t", 2, "c", "ip", items=[SIG] * 201)


def test_added_block_lists_each_item_and_only_the_text_of_a_date():
    block = added_block([SIG, DATE, AddedItem("text", 1, "k9", "secreto")])
    assert block.splitlines() == [
        '<added count="3">',
        "signature (firma) p1 id=k1",
        "date (fecha) p2 id=k2 «16/12/2026»",
        "text (texto) p1 id=k9",
        "</added>",
    ]
    assert "secreto" not in block


def test_added_block_says_nothing_was_added_and_is_empty_without_items():
    assert added_block([]) == '<added count="0">\nnada\n</added>'
    assert added_block(None) == ""


def test_use_case_passes_the_items_to_the_model(harness):
    h = harness(model=FakeModel(reply(("answer", {"text": "Hola"}))))
    h.use_case.answer(command("¿qué he añadido?", items=[SIG]))
    assert h.model.items == [(SIG,)]


def test_use_case_removes_by_rules_without_the_model(harness):
    h = harness(model=FakeModel(error=True))
    answer = h.use_case.answer(command("quita mi firma", items=[SIG]))
    assert answer.tool_calls == _remove(type="signature", which="all")
    assert h.tracer.traces[0].route == "rules"


@pytest.fixture(autouse=True)
def _no_ollama(monkeypatch):
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:9")


def _post(setup: Setup, items, request="quita mi firma"):
    return setup.post(request, page_text="Firma del titular:", page_count=1, items=items)


def test_router_takes_items_and_removes_by_rules():
    s = Setup()
    response = _post(s, [{"type": "signature", "page": 1, "id": "m4k2a1"}])
    assert response.status_code == 200
    assert response.json()["tool_calls"] == _remove(type="signature", which="all")
    assert s.anthropic.kwargs is None


def test_router_sends_the_added_block_to_haiku_out_of_the_document():
    s = Setup([tool_use("answer", {"text": "Tienes una firma y la fecha."})])
    response = _post(
        s,
        [
            {"type": "signature", "page": 1, "id": "a1"},
            {"type": "date", "page": 1, "id": "a2", "text": "16/12/2026"},
        ],
        request="¿qué he añadido?",
    )
    assert response.status_code == 200
    texts = [block["text"] for block in s.anthropic.kwargs["messages"][0]["content"]]
    assert texts[-2] == (
        '<added count="2">\nsignature (firma) p1 id=a1\n'
        "date (fecha) p1 id=a2 «16/12/2026»\n</added>"
    )
    assert "<added" not in texts[0]


def test_router_without_items_sends_no_added_block():
    s = Setup([tool_use("answer", {"text": "Hola"})])
    s.post("¿qué he añadido?", page_text="Firma:", page_count=1)
    texts = [block["text"] for block in s.anthropic.kwargs["messages"][0]["content"]]
    assert not any("<added" in text for text in texts)


@pytest.mark.parametrize(
    "items",
    [
        [{"type": "photo", "page": 1, "id": "a"}],
        [{"type": "signature", "page": 0, "id": "a"}],
        [{"type": "signature", "page": 1, "id": "<script>"}],
        [{"type": "date", "page": 1, "id": "a", "text": "<b>hoy</b>"}],
        [{"type": "signature", "page": 1, "id": "a"}] * 201,
        [{"type": "signature", "page": 2, "id": "a"}],
    ],
)
def test_router_rejects_bad_items(items):
    assert _post(Setup(), items).status_code == 422


def test_a_long_answer_is_clipped_instead_of_dropped(harness):
    from api.ask.domain import ANSWER_MAX_CHARS, clip_answers

    long = "palabra " * 120
    (call,) = clip_answers([{"name": "answer", "input": {"text": long, "evidence": []}}])
    assert len(call["input"]["text"]) < ANSWER_MAX_CHARS
    assert call["input"]["text"].endswith("palabra…")
    assert call["input"]["evidence"] == []
    h = harness(model=FakeModel(reply(("answer", {"text": long}))))
    answer = h.use_case.answer(command("¿qué pone?"))
    assert [c["name"] for c in answer.tool_calls] == ["answer"]


def test_a_long_answer_ends_at_its_last_whole_sentence_without_dots():
    from api.ask.domain import ANSWER_MAX_CHARS, clip_answers

    long = "La renta es de 49 € al mes y se paga por transferencia. " * 15
    (call,) = clip_answers([{"name": "answer", "input": {"text": long, "evidence": []}}])
    text = call["input"]["text"]
    assert len(text) < ANSWER_MAX_CHARS
    assert text.endswith("transferencia.")
    assert "…" not in text
