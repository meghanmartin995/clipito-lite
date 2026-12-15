"""El documento en caché y las páginas elegidas, de punta a punta del caso de uso (#123)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from api.ask.domain import (
    MAX_TRANSLATION_CHARS,
    NOT_FOUND_MESSAGE,
    AskCommand,
    PageText,
    compose_document,
    translation_source,
)
from api.ask.infrastructure import anthropic_model
from api.ask.infrastructure.anthropic_model import HaikuModel
from api.ask.infrastructure.langfuse_tracer import LangfuseTracer
from api.ask.infrastructure.metrics import PrometheusAskMetrics
from api.ask.infrastructure.ollama_model import OllamaModel
from api.ask.infrastructure.prompts import document_block
from api.ask.tests.conftest import (
    FakeAnthropic,
    FakeGuards,
    FakeModel,
    FakeTranslator,
    reply,
    tool_use,
)
from api.ask.tests.test_langfuse_tracer import _client, _trace
from api.guards import output, pii
from api.metrics import registry

LEASE = Path(__file__).parent / "fixtures" / "alquiler-10-paginas.json"
EPHEMERAL = {"type": "ephemeral"}


def _lease() -> list[PageText]:
    data = json.loads(LEASE.read_text(encoding="utf-8"))
    return [PageText(page["page"], page["text"]) for page in data["pages"]]


def _command(request: str, **kwargs) -> AskCommand:
    return AskCommand.create(
        request,
        "",
        10,
        "client-1",
        "10.0.0.1",
        pages=_lease(),
        current_page=kwargs.pop("current_page", 1),
        **kwargs,
    )


def _plan(command: AskCommand, **model_kwargs) -> list[dict]:
    client = FakeAnthropic([tool_use("answer", {"text": "x"})])
    HaikuModel(client, **model_kwargs).plan(
        command.request,
        command.page_text,
        command.page_count,
        extra_text=command.extra_text,
    )
    assert client.kwargs is not None
    (message,) = client.kwargs["messages"]
    return message["content"]


class PiiGuards(FakeGuards):
    """Enmascara con el enmascarado real de la API."""

    def mask(self, text: str) -> tuple[str, dict[str, str]]:
        self.masked_inputs.append(text)
        return pii.mask(text)


class QuoteGuards(FakeGuards):
    """Comprueba citas y respuestas con el guardrail 3 real."""

    def check_quotes(self, request, evidence, document):
        self.quote_checks.append((request, evidence, document))
        return output.check_quotes(request, evidence, document)

    def check_answer(self, request, text, document):
        self.answer_checks.append((request, text, document))
        return output.check_answer(request, text, document)


def test_document_block_has_its_own_breakpoint():
    content = _plan(_command("¿Dónde se resuelven los juicios? Tradúcelo"))
    document, request = content
    assert document["cache_control"] == EPHEMERAL
    assert document["text"].startswith('<document pages="10">')
    assert document["text"].endswith("</document>")
    assert request == {
        "type": "text",
        "text": "¿Dónde se resuelven los juicios? Tradúcelo",
    }


def test_two_breakpoints_at_most():
    client = FakeAnthropic([tool_use("fill", {})])
    command = _command("¿Cuánto es la renta?")
    HaikuModel(client).plan(
        command.request, command.page_text, 10, extra_text=command.extra_text
    )
    assert json.dumps(client.kwargs).count("cache_control") == 2


def test_below_minimum_sends_todays_message(monkeypatch):
    monkeypatch.setattr(
        anthropic_model, "MIN_CACHE_TOKENS", {"claude-haiku-5-5": 10**9}
    )
    content = _plan(AskCommand.create("¿Y la renta?", "Renta: 950 EUR", 1, "c", "ip"))
    assert content == [
        {"type": "text", "text": document_block("Renta: 950 EUR", 1)},
        {"type": "text", "text": "¿Y la renta?"},
    ]


def test_minimum_counts_from_the_start_of_the_prompt():
    # Un documento de pocas palabras va en caché: herramientas y prompt ya pasan del mínimo.
    content = _plan(AskCommand.create("¿Y la renta?", "Renta: 950 EUR", 1, "c", "ip"))
    assert content[0]["cache_control"] == EPHEMERAL


def test_page_count_is_the_total():
    command = _command("¿Cuánto es la renta?")
    assert command.pages_sent == (1, 3)
    head = _plan(command)[0]["text"]
    assert head.startswith('<document pages="10">\n[Página 1 (actual)]')


def test_chosen_pages_go_after_the_breakpoint():
    command = _command("¿Cuánto es la renta?", current_page=6)
    head, tail, request = _plan(command)
    assert head["cache_control"] == EPHEMERAL
    assert "cache_control" not in tail
    assert "cache_control" not in request
    assert "[Página 3]" in tail["text"] and "[Página 3]" not in head["text"]
    assert head["text"] + tail["text"] == document_block(command.document_text, 10)


def test_ollama_gets_both_parts():
    bodies: list[dict] = []
    model = OllamaModel.__new__(OllamaModel)
    model._model = "m"
    model._prompt_version = "v5"
    model._tools = []
    model._chat = lambda body, timeout: bodies.append(body) or {"message": {}}
    command = _command("¿Cuánto es la renta?")
    model.plan(command.request, command.page_text, 10, extra_text=command.extra_text)
    content = bodies[0]["messages"][-1]["content"]
    assert (
        content == f"{document_block(command.document_text, 10)}\n\n{command.request}"
    )


def test_document_masked_before_request(harness):
    lease = _lease()
    lease[0] = PageText(1, lease[0].text + "\nAval: D. Pedro Gil, DNI 00000000T.")
    h = harness(guards=PiiGuards(), model=FakeModel(reply(("answer", {"text": "ok"}))))
    for request in (
        "Mi DNI es 12345678Z. ¿Cuánto es la renta?",
        "¿Cuánto es la renta?",
    ):
        h.use_case.answer(
            AskCommand.create(request, "", 10, "c", "ip", pages=lease, current_page=1)
        )
    (first_request, first_page), (_, second_page) = h.model.calls
    assert "{{dni_2}}" in first_request
    assert "{{dni_1}}" in first_page
    # La parte fija, la que va en caché, no cambia con la petición.
    assert first_page == second_page


def test_separator_character_does_not_break_masking(harness):
    h = harness(model=FakeModel(reply(("answer", {"text": "ok"}))))
    h.use_case.answer(
        AskCommand.create("¿Qué pone ␞ aquí?", "Texto ␞ raro", 1, "c", "ip")
    )
    assert h.model.calls == [("¿Qué pone  aquí?", "Texto  raro")]


def test_quote_from_chosen_page_passes(harness):
    quote = "las partes se someten a los juzgados y tribunales de Valencia"
    command = _command("¿Qué juzgados resuelven las controversias?")
    assert command.pages_sent == (1, 9)
    # Con el recorte de hoy, la página 9 no llegaba al modelo ni al guardrail.
    assert quote not in compose_document(_lease(), 1)
    model = FakeModel(
        reply(
            (
                "answer",
                {
                    "text": "Los juzgados y tribunales de Valencia.",
                    "evidence": [{"quote": quote, "page": 9}],
                },
            )
        )
    )
    h = harness(guards=QuoteGuards(), model=model)
    answer = h.use_case.answer(command)
    (call,) = answer.tool_calls
    assert call["input"]["text"] != NOT_FOUND_MESSAGE
    assert call["input"]["evidence"] == [{"quote": quote, "page": 9}]
    (checked,) = h.guards.quote_checks
    assert checked[2] == command.document_text


def test_quote_outside_sent_pages_is_not_found(harness):
    command = _command("¿Cuánto es la renta?")
    model = FakeModel(
        reply(
            (
                "answer",
                {
                    "text": "Valencia.",
                    "evidence": [
                        {"quote": "los juzgados y tribunales de Valencia", "page": 9}
                    ],
                },
            )
        )
    )
    h = harness(guards=QuoteGuards(), model=model)
    (call,) = h.use_case.answer(command).tool_calls
    assert call["input"] == {"text": NOT_FOUND_MESSAGE}


def test_translation_uses_whole_document(harness):
    translator = FakeTranslator()
    model = FakeModel(reply(("translate", {"language": "en"})))
    h = harness(model=model, translator=translator)
    # La petición no pide traducir, así que el modelo ve solo algunas páginas.
    answer = h.use_case.answer(
        _command("¿Cuánto es la renta?", translate_on_server=True)
    )
    # El documento entero, con sus encabezados sin «(actual)» (#127).
    whole = translation_source(compose_document(_lease(), 1))
    ((text, language),) = translator.calls
    assert (text, language) == (whole[:MAX_TRANSLATION_CHARS], "en")
    assert "(actual)" not in text
    assert answer.translation["partial"] is True
    assert h.model.extra_texts[0].startswith("[Página 3]")


def test_cache_reads_reach_trace_and_metrics(harness):
    model = FakeModel(
        reply(
            ("answer", {"text": "950 EUR"}),
            cache_read_input_tokens=3716,
            cache_creation_input_tokens=12,
        )
    )
    h = harness(model=model)
    h.use_case.answer(_command("¿Cuánto es la renta?"))
    (trace,) = h.tracer.traces
    assert (trace.cache_read_input_tokens, trace.cache_creation_input_tokens) == (
        3716,
        12,
    )
    assert h.metrics.cache_usage == [(3716, 12)]
    assert trace.pages_sent == [1, 3]
    assert "[Página 3]" in trace.page_text


def test_prometheus_counts_cache_tokens():
    def sample(direction: str) -> float:
        return (
            registry.get_sample_value("ask_tokens_total", {"direction": direction})
            or 0.0
        )

    before = {d: sample(d) for d in ("input", "output", "cache_read", "cache_write")}
    PrometheusAskMetrics().tokens_and_cost(
        30, 70, 0.0001, cache_read_tokens=3716, cache_write_tokens=12
    )
    after = {d: sample(d) - before[d] for d in before}
    assert after == {"input": 30, "output": 70, "cache_read": 3716, "cache_write": 12}


def test_langfuse_trace_carries_pages_sent():
    client = _client()
    trace = _trace("browser-1")
    trace.pages_sent = [1, 3]
    LangfuseTracer(client).record(trace)
    ask = client.start_as_current_observation.call_args_list[0].kwargs
    assert ask["metadata"]["pages_sent"] == [1, 3]


@pytest.mark.parametrize("version", ["v4", "v5"])
def test_document_cache_with_every_recent_prompt(version):
    content = _plan(_command("¿Cuánto es la renta?"), prompt_version=version)
    assert content[0]["cache_control"] == EPHEMERAL
