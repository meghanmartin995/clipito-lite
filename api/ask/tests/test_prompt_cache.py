"""Caché de prompt: qué se marca, qué tokens se leen y cómo se suman a la traza."""

from __future__ import annotations

import json
from dataclasses import replace
from types import SimpleNamespace

import pytest

from api.ask.infrastructure.anthropic_model import HaikuModel
from api.ask.infrastructure.prompts import PROMPTS
from api.ask.tests.conftest import (
    FakeAnthropic,
    FakeModel,
    FakeTranslator,
    command,
    reply,
    text_block,
    tool_use,
)

PRICE_IN, PRICE_OUT, PRICE_READ, PRICE_WRITE = 0.10, 0.50, 0.01, 0.125


def _usage(**fields) -> SimpleNamespace:
    return SimpleNamespace(input_tokens=100, output_tokens=50, **fields)


@pytest.mark.parametrize("version", sorted(PROMPTS))
def test_plan_marks_tools_system_and_document_for_cache(version):
    client = FakeAnthropic([tool_use("fill", {})])
    HaikuModel(client, prompt_version=version).plan("pide", "texto", 1)
    kwargs = client.kwargs
    assert kwargs["system"] == [
        {
            "type": "text",
            "text": PROMPTS[version],
            "cache_control": {"type": "ephemeral"},
        }
    ]
    assert kwargs["tools"]
    assert all("cache_control" not in tool for tool in kwargs["tools"])
    (message,) = kwargs["messages"]
    document, request = message["content"]
    assert document["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" not in request
    assert json.dumps(kwargs).count("cache_control") == 2


def test_reply_reads_cache_tokens_and_prices_cache_reads():
    client = FakeAnthropic(
        [tool_use("fill", {})],
        usage=_usage(cache_read_input_tokens=2000, cache_creation_input_tokens=0),
    )
    result = HaikuModel(client).plan("x", "y", 1)
    assert result.cache_read_input_tokens == 2000
    assert result.cost == pytest.approx(
        (100 * PRICE_IN + 50 * PRICE_OUT + 2000 * PRICE_READ) / 1e6
    )
    as_input = (2100 * PRICE_IN + 50 * PRICE_OUT) / 1e6
    assert result.cost < as_input


def test_reply_prices_cache_writes():
    client = FakeAnthropic(
        [tool_use("fill", {})],
        usage=_usage(cache_read_input_tokens=0, cache_creation_input_tokens=1500),
    )
    result = HaikuModel(client).plan("x", "y", 1)
    assert result.cache_creation_input_tokens == 1500
    assert result.cost == pytest.approx(
        (100 * PRICE_IN + 50 * PRICE_OUT + 1500 * PRICE_WRITE) / 1e6
    )


def test_reply_without_cache_fields_counts_zero():
    client = FakeAnthropic([tool_use("fill", {})], usage=_usage())
    result = HaikuModel(client).plan("x", "y", 1)
    assert (result.cache_read_input_tokens, result.cache_creation_input_tokens) == (
        0,
        0,
    )
    assert result.cost == pytest.approx((100 * PRICE_IN + 50 * PRICE_OUT) / 1e6)


def test_translate_sends_no_cache_control_and_counts_cache_tokens():
    client = FakeAnthropic(
        [text_block("hello")],
        usage=_usage(cache_read_input_tokens=30, cache_creation_input_tokens=40),
    )
    result = HaikuModel(client).translate("hola", "en")
    assert "cache_control" not in json.dumps(client.kwargs)
    assert result.cache_read_input_tokens == 30
    assert result.cache_creation_input_tokens == 40
    assert result.cost == pytest.approx(
        (100 * PRICE_IN + 50 * PRICE_OUT + 30 * PRICE_READ + 40 * PRICE_WRITE) / 1e6
    )


def test_trace_sums_cache_tokens_of_every_call(harness):
    model_reply = replace(
        reply(("translate", {"language": "en"})),
        cache_read_input_tokens=500,
        cache_creation_input_tokens=20,
    )
    translator = FakeTranslator()
    translator.reply = replace(
        translator.reply, cache_read_input_tokens=7, cache_creation_input_tokens=3
    )
    h = harness(model=FakeModel(model_reply), translator=translator)
    h.use_case.answer(command("traduce", page_text="hola", translate_on_server=True))
    trace = h.tracer.traces[0]
    assert trace.cache_read_input_tokens == 507
    assert trace.cache_creation_input_tokens == 23
    assert trace.input_tokens == 100 + 200
