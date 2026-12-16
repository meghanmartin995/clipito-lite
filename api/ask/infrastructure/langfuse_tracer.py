"""Trazas de la caja de peticiones en Langfuse."""

from __future__ import annotations

from typing import Any

from langfuse import Langfuse, propagate_attributes

from api.ask.application import AskTrace

EVAL_CLIENT_PREFIX = "eval-"
LOADTEST_CLIENT_PREFIX = "loadtest-"
# Entorno de Langfuse de las trazas de la evaluación y de la prueba de carga; el resto
# lleva el entorno del proceso (`production`, `development` o el de la variable).
ORIGIN_ENVIRONMENTS = {EVAL_CLIENT_PREFIX: "eval", LOADTEST_CLIENT_PREFIX: "loadtest"}
DEFAULT_ENVIRONMENT = "development"
# Nombre de la observación de la llamada al modelo; hasta #216 era `haiku`, el único modelo.
GENERATION_NAME = "llm"


def trace_environment(client_id: str, default: str = DEFAULT_ENVIRONMENT) -> str:
    """`eval` o `loadtest` según el prefijo del id; si no, el entorno del proceso."""
    for prefix, environment in ORIGIN_ENVIRONMENTS.items():
        if client_id.startswith(prefix):
            return environment
    return default


def _input(trace: AskTrace) -> dict[str, Any]:
    """Entrada de la traza: petición, documento y, si la hay, la conversación enmascarada."""
    data: dict[str, Any] = {"request": trace.request, "page_text": trace.page_text}
    if trace.history:
        data["history"] = trace.history
    if trace.history_summary:
        data["history_summary"] = trace.history_summary
    return data


class NullTracer:
    def record(self, trace: AskTrace) -> str | None:
        return None


class LangfuseTracer:
    def __init__(
        self, client: Langfuse, environment: str = DEFAULT_ENVIRONMENT
    ) -> None:
        self._client = client
        self._environment = environment

    def record(self, trace: AskTrace) -> str | None:
        environment = trace_environment(trace.client_id, self._environment)
        attributes: dict[str, str] = {"trace_name": "ask", "environment": environment}
        # Solo los ids de la evaluación y de la prueba de carga llevan user_id;
        # el de un navegador no sale.
        if environment in ORIGIN_ENVIRONMENTS.values():
            attributes["user_id"] = trace.client_id
        with (
            propagate_attributes(**attributes),
            self._client.start_as_current_observation(
                name="ask",
                input=_input(trace),
                output={"tool_calls": trace.valid_tool_calls},
                metadata={
                    "prompt_version": trace.prompt_version,
                    "route": trace.route,
                    "outcome": trace.outcome,
                    "latency_seconds": trace.latency_seconds,
                    "events": trace.events,
                    "pages_sent": trace.pages_sent,
                    # Lo que pidió la persona y lo que respondió: si no coinciden, un
                    # evento `model_fallback` dice por qué (#216).
                    "model_choice": trace.model_choice,
                    "model": trace.model,
                    "first_event_seconds": trace.first_event_seconds,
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
            name=GENERATION_NAME,
            as_type="generation",
            model=trace.model,
            input=_input(trace),
            output={"tool_calls": trace.model_tool_calls},
            usage_details=usage,
            cost_details=costs,
            metadata={
                "prompt_version": trace.prompt_version,
                "model_choice": trace.model_choice,
            },
        ):
            pass


def build_tracer(
    public_key: str | None,
    secret_key: str | None,
    host: str | None,
    environment: str = DEFAULT_ENVIRONMENT,
) -> Any:
    """`LangfuseTracer` si hay las dos claves; si no, `NullTracer`."""
    if not public_key or not secret_key:
        return NullTracer()
    return LangfuseTracer(
        Langfuse(public_key=public_key, secret_key=secret_key, host=host or None),
        environment=environment,
    )
