"""Elección de modelo (#216): Sonnet o Haiku, paso a Haiku al 70 % del presupuesto,
respuesta solo de texto y avances en streaming."""

from datetime import date
from types import SimpleNamespace

import pytest

from api.ask.application import ModelReply
from api.ask.domain import (
    AskCommand,
    AskError,
    MonthlySpend,
    is_budget_tight,
    model_for,
    text_reply_as_answer,
)
from api.ask.infrastructure.anthropic_model import (
    PRICES_PER_MTOK,
    ClaudeModel,
    without_truncated_call,
)
from api.ask.infrastructure.memory_spend import MemorySpend
from api.ask.infrastructure.prompts import AUTO_TOOL_NOTE, PROMPTS
from api.ask.tests.conftest import (
    DNI,
    FakeAnthropic,
    FakeModel,
    command,
    reply,
    text_block,
    tool_use,
)

MONTH = date(2026, 12, 1)


def _model(name: str) -> FakeModel:
    return FakeModel(
        ModelReply(
            tool_calls=[{"name": "fill", "input": {}}],
            cost=0.01,
            model=f"claude-{name}-5-5",
            prompt_version="v1",
        )
    )


def _choice(name: str) -> AskCommand:
    return AskCommand.create("resalta renta", "", 2, "c", "ip", model_choice=name)


# --- Dominio ---


def test_model_for_keeps_the_choice_under_seventy_percent():
    assert model_for("sonnet", MonthlySpend(6.99), 10.0) == "sonnet"
    assert model_for("haiku", MonthlySpend(0.0), 10.0) == "haiku"


def test_model_for_falls_back_to_haiku_at_seventy_percent():
    assert is_budget_tight(MonthlySpend(7.0), 10.0)
    assert model_for("sonnet", MonthlySpend(7.0), 10.0) == "haiku"


def test_model_for_without_spend_keeps_the_choice():
    # La clave propia no mira el presupuesto del servidor.
    assert model_for("sonnet", None, 10.0) == "sonnet"


def test_unknown_choice_is_the_default():
    assert model_for("opus", MonthlySpend(0.0), 10.0) == "sonnet"


def test_command_rejects_a_model_outside_the_list():
    with pytest.raises(AskError):
        AskCommand.create("hola", "", 1, "c", "ip", model_choice="opus")


def test_text_reply_becomes_an_answer_only_without_calls():
    calls = [{"name": "fill", "input": {}}]
    assert text_reply_as_answer(calls, "voy") is calls
    assert text_reply_as_answer([], "  ") == []
    assert text_reply_as_answer([], " Tiene 2 páginas. ") == [
        {"name": "answer", "input": {"text": "Tiene 2 páginas."}}
    ]


# --- Caso de uso ---


def test_the_chosen_model_answers(harness):
    sonnet, haiku = _model("sonnet"), _model("haiku")
    h = harness(model=sonnet, models={"sonnet": sonnet, "haiku": haiku})
    answer = h.use_case.answer(_choice("haiku"))
    assert haiku.calls and not sonnet.calls
    assert answer.model == "claude-haiku-5-5"
    assert h.tracer.traces[0].model_choice == "haiku"


def test_without_a_choice_sonnet_answers(harness):
    sonnet, haiku = _model("sonnet"), _model("haiku")
    h = harness(model=sonnet, models={"sonnet": sonnet, "haiku": haiku})
    answer = h.use_case.answer(command())
    assert answer.model == "claude-sonnet-5-5"
    assert h.tracer.traces[0].model_choice == "sonnet"


def test_sonnet_falls_back_to_haiku_past_seventy_percent_and_says_so(harness):
    sonnet, haiku = _model("sonnet"), _model("haiku")
    spend = MemorySpend()
    spend.record(MONTH, 7.5)
    h = harness(
        model=sonnet,
        models={"sonnet": sonnet, "haiku": haiku},
        spend=spend,
        budget=10.0,
    )
    answer = h.use_case.answer(_choice("sonnet"))
    assert answer.model == "claude-haiku-5-5"
    assert not sonnet.calls
    trace = h.tracer.traces[0]
    assert trace.model_choice == "sonnet"
    assert trace.model == "claude-haiku-5-5"
    assert {
        "guard": "budget",
        "reason": "model_fallback",
        "from": "sonnet",
        "to": "haiku",
    } in trace.events
    # El coste del modelo que respondió cuenta en el gasto del mes.
    assert spend.find(MONTH).spent == pytest.approx(7.51)


def test_sonnet_stays_under_seventy_percent(harness):
    sonnet, haiku = _model("sonnet"), _model("haiku")
    spend = MemorySpend()
    spend.record(MONTH, 6.0)
    h = harness(
        model=sonnet,
        models={"sonnet": sonnet, "haiku": haiku},
        spend=spend,
        budget=10.0,
    )
    assert h.use_case.answer(_choice("sonnet")).model == "claude-sonnet-5-5"
    assert not [e for e in h.tracer.traces[0].events if e.get("guard") == "budget"]


def test_a_text_only_reply_is_validated_as_an_answer(harness):
    model = FakeModel(
        ModelReply(tool_calls=[], text="La renta es de 850 euros.", model="claude-sonnet-5-5")
    )
    h = harness(model=model)
    answer = h.use_case.answer(command("explícame la cláusula de renta"))
    assert answer.tool_calls == [
        {"name": "answer", "input": {"text": "La renta es de 850 euros."}}
    ]
    # Pasa por el chequeo de citas, como cualquier `answer`.
    assert h.guards.quote_checks
    assert {"guard": "output", "reason": "text_as_answer"} in h.tracer.traces[0].events


class StreamingModel(FakeModel):
    """Modelo falso que avisa de un paso y de un borrador antes de responder."""

    def plan(self, *args, on_event=None, **kwargs):
        if on_event is not None:
            on_event({"type": "step", "name": "fill"})
            on_event({"type": "text", "text": "Tu DNI es {{dni_1}}"})
        return super().plan(*args, **kwargs)


def test_events_reach_the_caller_without_markers_and_time_the_first(harness):
    model = StreamingModel(reply(("fill", {})))
    h = harness(model=model)
    seen: list[dict] = []
    answer = h.use_case.answer(
        command("pon mi dni", page_text=f"DNI {DNI}"), on_event=seen.append
    )
    assert seen[0] == {"type": "step", "name": "fill"}
    # Con las reglas de la respuesta final: el DNI del documento no se repite.
    assert DNI not in seen[1]["text"] and "{{" not in seen[1]["text"]
    assert answer.tool_calls == [{"name": "fill", "input": {}}]
    assert h.tracer.traces[0].first_event_seconds is not None


def test_a_failing_listener_does_not_change_the_answer(harness):
    h = harness(model=StreamingModel(reply(("fill", {}))))

    def boom(event):
        raise RuntimeError("se cerró la conexión")

    answer = h.use_case.answer(command(), on_event=boom)
    assert answer.tool_calls == [{"name": "fill", "input": {}}]


def test_without_listener_the_model_gets_no_on_event(harness):
    # FakeModel no acepta `on_event`: sin streaming no se le pasa.
    h = harness(model=FakeModel(reply(("fill", {}))))
    assert h.use_case.answer(command()).tool_calls == [{"name": "fill", "input": {}}]


# --- Adaptador de Claude ---


def test_sonnet_uses_auto_tools_without_thinking_and_the_note():
    client = FakeAnthropic([tool_use("fill", {})])
    ClaudeModel(client, prompt_version="v7", model="claude-sonnet-5-5").plan(
        "rellena", "texto", 1
    )
    assert client.kwargs["tool_choice"] == {"type": "auto"}
    assert client.kwargs["thinking"] == {"type": "between_tools"}
    system = client.kwargs["system"][0]
    assert system["text"] == f"{PROMPTS['v7']}\n\n{AUTO_TOOL_NOTE}"
    assert system["cache_control"] == {"type": "ephemeral"}


def test_haiku_keeps_forced_tools_and_disabled_thinking():
    client = FakeAnthropic([tool_use("fill", {})])
    ClaudeModel(client, prompt_version="v7").plan("rellena", "texto", 1)
    assert client.kwargs["tool_choice"] == {"type": "any"}
    assert client.kwargs["thinking"] == {"type": "disabled"}
    assert client.kwargs["system"][0]["text"] == PROMPTS["v7"]


def test_sonnet_cost_uses_sonnet_prices():
    usage = SimpleNamespace(
        input_tokens=1000,
        output_tokens=100,
        cache_read_input_tokens=2000,
        cache_creation_input_tokens=0,
    )
    client = FakeAnthropic([tool_use("fill", {})], usage=usage)
    result = ClaudeModel(client, model="claude-sonnet-5-5").plan("rellena", "", 1)
    price_in, price_out, price_read, _ = PRICES_PER_MTOK["claude-sonnet-5-5"]
    assert result.cost == pytest.approx(
        (1000 * price_in + 100 * price_out + 2000 * price_read) / 1_000_000
    )
    assert result.model == "claude-sonnet-5-5"


def test_sonnet_prices_are_the_published_ones():
    assert PRICES_PER_MTOK["claude-sonnet-5-5"] == (2.00, 10.00, 0.10, 2.50)
    assert PRICES_PER_MTOK["claude-haiku-5-5"] == (0.10, 0.50, 0.01, 0.125)


def test_a_text_only_reply_comes_back_as_text():
    client = FakeAnthropic([text_block("Tiene 1 página.")])
    result = ClaudeModel(client, model="claude-sonnet-5-5").plan("¿páginas?", "", 1)
    assert result.tool_calls == []
    assert result.text == "Tiene 1 página."


def test_a_refusal_leaves_nothing_to_run():
    client = FakeAnthropic([tool_use("fill", {})])
    original = client._create

    def refused(**kwargs):
        response = original(**kwargs)
        response.stop_reason = "refusal"
        return response

    client.messages.create = refused
    result = ClaudeModel(client, model="claude-sonnet-5-5").plan("x", "", 1)
    assert result.tool_calls == []
    assert result.text == ""


def test_a_call_cut_by_max_tokens_is_dropped():
    blocks = [tool_use("fill", {}), tool_use("sign", {})]
    assert without_truncated_call(blocks, "max_tokens") == blocks[:1]
    assert without_truncated_call(blocks, "tool_use") == blocks


class _Stream:
    """`messages.stream` falso: eventos fijos y el mensaje final."""

    def __init__(self, events, final):
        self.events = events
        self.final = final

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def __iter__(self):
        return iter(self.events)

    def get_final_message(self):
        return self.final


def _start(block):
    return SimpleNamespace(type="content_block_start", content_block=block)


def test_streaming_sends_steps_and_the_answer_draft():
    answer = SimpleNamespace(type="tool_use", name="answer", input={})
    fill = SimpleNamespace(type="tool_use", name="fill", input={})
    events = [
        _start(fill),
        _start(answer),
        SimpleNamespace(type="input_json", partial_json="", snapshot={"text": "Tie"}),
        SimpleNamespace(
            type="input_json", partial_json="", snapshot={"text": "Tiene 2"}
        ),
        # `evidence` llega después: el texto no cambia y no se vuelve a enviar.
        SimpleNamespace(
            type="input_json",
            partial_json="",
            snapshot={"text": "Tiene 2", "evidence": []},
        ),
    ]
    final = SimpleNamespace(
        content=[
            tool_use("fill", {}),
            tool_use("answer", {"text": "Tiene 2 páginas."}),
        ],
        usage=SimpleNamespace(input_tokens=10, output_tokens=5),
        stop_reason="tool_use",
    )
    sent: dict = {}

    def stream(**kwargs):
        sent.update(kwargs)
        return _Stream(events, final)

    client = SimpleNamespace(messages=SimpleNamespace(stream=stream))
    seen: list[dict] = []
    result = ClaudeModel(client, model="claude-sonnet-5-5").plan(
        "x", "", 2, on_event=seen.append
    )
    assert seen == [
        {"type": "step", "name": "fill"},
        {"type": "text", "text": "Tie"},
        {"type": "text", "text": "Tiene 2"},
    ]
    assert [c["name"] for c in result.tool_calls] == ["fill", "answer"]
    # En streaming, la entrada de cada herramienta llega mientras se escribe.
    assert all(tool["eager_input_streaming"] for tool in sent["tools"])
