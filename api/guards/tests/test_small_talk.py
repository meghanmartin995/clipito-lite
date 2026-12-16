"""Charla sin petición (#212): se para con reglas, sin llamar a Haiku."""

from __future__ import annotations

import pytest

from api.guards import topic


@pytest.mark.parametrize(
    "request_text",
    [
        "how are u today",
        "How are you?",
        "hola",
        "Hola, ¿qué tal?",
        "qué tal estás",
        "buenos días",
        "hi",
    ],
)
def test_small_talk_alone_is_off_topic_by_rules(request_text):
    assert topic.check_rules(request_text) == {
        "allowed": False,
        "reason": "off_topic",
        "source": "rules",
    }


@pytest.mark.parametrize(
    "request_text",
    ["hola, rellénalo", "hola que tal, firma el documento", "qué tal la página 2"],
)
def test_a_greeting_with_an_order_passes(request_text):
    assert topic.check_rules(request_text)["allowed"] is True
