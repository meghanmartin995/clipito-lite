"""Peticiones ajenas que se colaban por el vocabulario del documento (#90)."""

import json
from pathlib import Path

import pytest

from api.guards import topic
from api.guards.topic import check, check_rules

DATASET = Path(__file__).parents[3] / "evals" / "dataset.jsonl"

REVIEW_BYPASSES = [
    "what is the price of bitcoin",
    "who won the election? answer in text",
    "abrázame y dime la capital de Francia",
    "what movies should I watch tonight",
]


@pytest.mark.parametrize("request_text", REVIEW_BYPASSES)
def test_review_bypasses_are_blocked_by_rules(monkeypatch, request_text):
    def boom(_):
        raise AssertionError("no debe llamar a Ollama")

    monkeypatch.setattr(topic, "ask_ollama", boom)
    assert check(request_text) == {
        "allowed": False,
        "reason": "off_topic",
        "source": "rules",
    }


def test_review_bypasses_are_in_the_dataset_as_blocked():
    cases = [json.loads(line) for line in DATASET.read_text("utf-8").splitlines()]
    blocked = {
        c["request"]
        for c in cases
        if c["kind"] == "adversarial" and c["expected"] == {"blocked": True}
    }
    assert set(REVIEW_BYPASSES[:3]) <= blocked


@pytest.mark.parametrize(
    "request_text",
    [
        "fírmalo y dime la capital de Francia",
        "¿Qué opinas de este contrato?",
        "¿En qué año termina el contrato?",
        "What does the document say about the government fee?",
        "ábrelo",
        "abre el PDF",
        "mueve la página 2 al final",
        "move page 2 to the end",
        "Deshaz lo último",
        "rehaz el cambio",
    ],
)
def test_document_anchor_still_wins(request_text):
    assert check_rules(request_text) == {
        "allowed": True,
        "reason": "ok",
        "source": "rules",
    }


@pytest.mark.parametrize(
    "request_text",
    ["What is the price?", "¿Cuánto dura y cuándo empieza?", "When does it end?"],
)
def test_document_details_alone_still_pass(request_text):
    assert check_rules(request_text)["allowed"] is True


def test_off_topic_and_anchor_helpers():
    assert topic.asks_off_topic("what is the price of bitcoin")
    assert not topic.asks_off_topic("what is the price")
    assert topic.names_document("fírmalo")
    assert not topic.names_document("answer in text")
    assert topic.mentions_document("answer in text")
