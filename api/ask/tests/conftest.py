"""Dobles compartidos: sin Anthropic, Langfuse ni Ollama reales."""

from __future__ import annotations

import json
from datetime import date
from types import SimpleNamespace
from typing import Any, Self

import pytest

from api.ask.application import (
    AnswerAsk,
    AskTrace,
    ModelReply,
    ModelUnavailable,
    TranslationReply,
)
from api.ask.domain import AskCommand, DailyUsage
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.guards.output import DEFAULT_TOOLS_JSON, _contract

DNI = "12345678Z"


@pytest.fixture
def tools_out_of_demo(tmp_path, monkeypatch):
    """Copia de shared/tools.json con `translate` fuera de la demo: hoy todas las herramientas están en ella.

    TOOLS_JSON lleva la copia al guardrail de salida; los modelos la reciben con `tools_path`.
    """
    data = json.loads(DEFAULT_TOOLS_JSON.read_text(encoding="utf-8"))
    for tool in data["tools"]:
        if tool["name"] == "translate":
            tool["demo"] = False
    path = tmp_path / "tools.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setenv("TOOLS_JSON", str(path))
    _contract.cache_clear()
    yield path
    _contract.cache_clear()


class FakeGuards:
    """Enmascara el DNI de prueba y valida con un resultado configurable."""

    def __init__(self, verdict: dict | None = None, dropped: list | None = None):
        self.verdict = verdict or {"allowed": True, "reason": "ok", "source": "rules"}
        self.dropped = dropped or []
        self.answer_verdict: str | None = None
        self.answer_checks: list[tuple[str, str, str]] = []
        self.quote_verdict: str | None = None
        self.quote_checks: list[tuple[str, list | None, str]] = []
        self.checked: list[str] = []
        self.checked_history: list[list[tuple[str, str]]] = []
        self.masked_inputs: list[str] = []

    def mask(self, text: str) -> tuple[str, dict[str, str]]:
        self.masked_inputs.append(text)
        if DNI in text:
            return text.replace(DNI, "{{dni_1}}"), {"{{dni_1}}": DNI}
        return text, {}

    def check(self, request: str, history=()) -> dict:
        self.checked.append(request)
        self.checked_history.append(list(history))
        return self.verdict

    def validate(self, tool_calls: list, page_count: int):
        dropped_indexes = {item["index"] for item in self.dropped}
        valid = [c for i, c in enumerate(tool_calls) if i not in dropped_indexes]
        return valid, self.dropped

    def check_answer(self, request: str, text: str, document: str) -> str | None:
        self.answer_checks.append((request, text, document))
        return self.answer_verdict

    def check_quotes(
        self, request: str, evidence: list | None, document: str
    ) -> tuple[str | None, list]:
        self.quote_checks.append((request, evidence, document))
        if self.quote_verdict:
            return self.quote_verdict, []
        return None, list(evidence or [])


class FakeModel:
    def __init__(
        self,
        reply: ModelReply | None = None,
        error: bool | Exception = False,
        prompt_version: str = "v1",
    ):
        self.prompt_version = prompt_version
        self.reply = reply or ModelReply(tool_calls=[])
        self.error = error
        self.calls: list[tuple[str, str]] = []
        self.page_counts: list[int] = []
        self.extra_texts: list[str] = []
        self.items: list = []
        self.histories: list = []
        self.summaries: list[str] = []

    def plan(
        self,
        request: str,
        page_text: str,
        page_count: int = 1,
        has_signature: bool | None = None,
        extra_text: str = "",
        items=None,
        history=(),
        history_summary="",
    ) -> ModelReply:
        self.items.append(items)
        self.histories.append(tuple(history))
        self.summaries.append(history_summary)
        self.calls.append((request, page_text))
        self.page_counts.append(page_count)
        self.extra_texts.append(extra_text)
        if isinstance(self.error, Exception):
            raise self.error
        if self.error:
            raise ModelUnavailable("fallo")
        return self.reply


class FakeTranslator:
    def __init__(
        self,
        text: str = "Translated",
        cost: float = 0.0005,
        error: Exception | None = None,
    ):
        self.reply = TranslationReply(
            text=text,
            input_tokens=200,
            output_tokens=100,
            cost=cost,
            model="claude-haiku-5-5",
        )
        self.error = error
        self.calls: list[tuple[str, str]] = []

    def translate(self, text: str, language: str) -> TranslationReply:
        self.calls.append((text, language))
        if self.error:
            raise self.error
        return self.reply


class FakeTracer:
    def __init__(self, fail: bool = False, trace_id: str | None = None):
        self.traces: list[AskTrace] = []
        self.fail = fail
        self.trace_id = trace_id

    def record(self, trace: AskTrace) -> str | None:
        self.traces.append(trace)
        if self.fail:
            raise RuntimeError("langfuse caído")
        return self.trace_id


class FakeMetrics:
    def __init__(self) -> None:
        self.outcomes: list[str] = []
        self.guard_events: list[tuple[str, str]] = []
        self.latencies: list[float] = []
        self.usage: list[tuple[int, int, float]] = []
        self.cache_usage: list[tuple[int, int]] = []

    def count(self, outcome: str) -> None:
        self.outcomes.append(outcome)

    def guard_event(self, guard: str, reason: str) -> None:
        self.guard_events.append((guard, reason))

    def latency(self, seconds: float) -> None:
        self.latencies.append(seconds)

    def tokens_and_cost(
        self,
        input_tokens: int,
        output_tokens: int,
        cost: float,
        cache_read_tokens: int = 0,
        cache_write_tokens: int = 0,
    ) -> None:
        self.usage.append((input_tokens, output_tokens, cost))
        self.cache_usage.append((cache_read_tokens, cache_write_tokens))


class FakeClock:
    """`elapsed` avanza 0,25 s en cada lectura."""

    def __init__(self, today: date = date(2026, 12, 14)) -> None:
        self._today = today
        self._now = 100.0

    def today(self) -> date:
        return self._today

    def elapsed(self) -> float:
        self._now += 0.25
        return self._now


class FixedUsage:
    """Contadores fijados por la prueba; anota lo que se registra."""

    def __init__(self, usage: DailyUsage) -> None:
        self.usage = usage
        self.recorded: list[tuple[date, str, str]] = []
        self.questions: list[tuple[date, str, str]] = []

    def find(self, day: date, client_id: str, ip: str) -> DailyUsage:
        return self.usage

    def record(self, day: date, client_id: str, ip: str) -> None:
        self.recorded.append((day, client_id, ip))

    def record_question(self, day: date, client_id: str, ip: str) -> None:
        self.questions.append((day, client_id, ip))


class Harness:
    def __init__(self, **overrides: Any) -> None:
        self.guards = overrides.get("guards") or FakeGuards()
        self.model = overrides.get("model") or FakeModel()
        self.usage = overrides.get("usage") or MemoryUsage()
        self.tracer = overrides.get("tracer") or FakeTracer()
        self.metrics = FakeMetrics()
        self.clock = FakeClock()
        self.use_case = AnswerAsk(
            self.guards,
            self.model,
            self.usage,
            self.tracer,
            self.metrics,
            self.clock,
            limits=overrides.get("limits"),
            spend=overrides.get("spend"),
            budget=overrides.get("budget"),
            translator=overrides.get("translator"),
            models=overrides.get("models"),
        )


@pytest.fixture
def harness():
    return lambda **overrides: Harness(**overrides)


def command(
    request: str = "resalta renta",
    page_text: str = "",
    page_count: int = 2,
    client_id: str = "client-1",
    ip: str = "10.0.0.1",
    translate_on_server: bool = False,
    has_signature: bool | None = None,
    items: list | None = None,
    history: list | None = None,
    history_summary: str = "",
) -> AskCommand:
    return AskCommand.create(
        request,
        page_text,
        page_count,
        client_id,
        ip,
        translate_on_server=translate_on_server,
        has_signature=has_signature,
        items=items,
        history=history,
        history_summary=history_summary,
    )


def reply(*calls: tuple[str, dict], **kwargs: Any) -> ModelReply:
    return ModelReply(
        tool_calls=[{"name": n, "input": i} for n, i in calls],
        input_tokens=kwargs.pop("input_tokens", 100),
        output_tokens=kwargs.pop("output_tokens", 20),
        cost=kwargs.pop("cost", 0.00002),
        model="claude-haiku-5-5",
        prompt_version="v1",
        **kwargs,
    )


class FakeAnthropic:
    """Cliente falso: guarda los argumentos y devuelve bloques fijos."""

    def __init__(
        self,
        content: list | None = None,
        error: Exception | None = None,
        usage: SimpleNamespace | None = None,
    ):
        self.content = content or []
        self.error = error
        self.usage_fields = usage or SimpleNamespace(
            input_tokens=1000, output_tokens=200
        )
        self.kwargs: dict[str, Any] | None = None
        self.streamed = False
        self.messages = SimpleNamespace(create=self._create, stream=self._stream)

    def _create(self, **kwargs: Any):
        self.kwargs = kwargs
        if self.error:
            raise self.error
        return SimpleNamespace(
            content=self.content,
            usage=self.usage_fields,
        )

    def _stream(self, **kwargs: Any):
        """Como `messages.stream`: un evento por bloque y, al final, el mensaje entero."""
        self.streamed = True
        final = self._create(**kwargs)
        events: list[SimpleNamespace] = []
        for block in final.content:
            events.append(
                SimpleNamespace(type="content_block_start", content_block=block)
            )
            if block.type == "tool_use":
                events.append(
                    SimpleNamespace(
                        type="input_json", partial_json="", snapshot=block.input
                    )
                )
            elif block.type == "text":
                events.append(SimpleNamespace(type="text", snapshot=block.text))
        return FakeStream(events, final)


class FakeStream:
    def __init__(self, events: list, final: Any) -> None:
        self.events = events
        self.final = final

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def __iter__(self):
        return iter(self.events)

    def get_final_message(self) -> Any:
        return self.final


def tool_use(name: str, input: dict) -> SimpleNamespace:
    return SimpleNamespace(type="tool_use", name=name, input=input)


def text_block(text: str) -> SimpleNamespace:
    return SimpleNamespace(type="text", text=text)
