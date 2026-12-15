"""Trazas de la caja de peticiones en Langfuse."""

from __future__ import annotations

from typing import Any

from langfuse import Langfuse, propagate_attributes

from api.ask.application import AskTrace

EVAL_CLIENT_PREFIX = "eval-"


class NullTracer:
    def record(self, trace: AskTrace) -> str | None:
        return None


class LangfuseTracer:
    def __init__(self, client: Langfuse) -> None:
        self._client = client

    def record(self, trace: AskTrace) -> str | None:
        # Solo los ids de la evaluación llevan user_id; el de un navegador no sale.
        attributes: dict[str, str] = {"trace_name": "ask"}
        if trace.client_id.startswith(EVAL_CLIENT_PREFIX):
            attributes["user_id"] = trace.client_id
        with (
            propagate_attributes(**attributes),
            self._client.start_as_current_observation(
                name="ask",
                input={"request": trace.request, "page_text": trace.page_text},
                output={"tool_calls": trace.valid_tool_calls},
                metadata={
                    "prompt_version": trace.prompt_version,
                    "route": trace.route,
                    "outcome": trace.outcome,
                    "latency_seconds": trace.latency_seconds,
                    "events": trace.events,
                },
            ) as root,
        ):
            trace_id = root.trace_id
            if trace.model:
                self._generation(trace)
            for event in trace.events:
                self._client.create_event(
                    name=f"guard_{event.get('guard', '')}", metadata=event
                )
        return trace_id

    def _generation(self, trace: AskTrace) -> None:
        usage: dict[str, int] = {
            "input": trace.input_tokens,
            "output": trace.output_tokens,
            "cache_read_input_tokens": trace.cache_read_input_tokens,
            "cache_creation_input_tokens": trace.cache_creation_input_tokens,
        }
        costs: dict[str, float] = {"total": trace.cost}
        with self._client.start_as_current_observation(
            name="haiku",
            as_type="generation",
            model=trace.model,
            input={"request": trace.request, "page_text": trace.page_text},
            output={"tool_calls": trace.model_tool_calls},
            usage_details=usage,
            cost_details=costs,
            metadata={"prompt_version": trace.prompt_version},
        ):
            pass


def build_tracer(
    public_key: str | None, secret_key: str | None, host: str | None
) -> Any:
    """`LangfuseTracer` si hay las dos claves; si no, `NullTracer`."""
    if not public_key or not secret_key:
        return NullTracer()
    return LangfuseTracer(
        Langfuse(public_key=public_key, secret_key=secret_key, host=host or None)
    )
