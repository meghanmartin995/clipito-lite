"""Métricas de Prometheus de la caja de peticiones."""

from __future__ import annotations

from prometheus_client import Counter, Histogram

from api.metrics import registry

ask_requests_total = Counter(
    "ask_requests_total",
    "Peticiones de la caja por resultado",
    ["outcome"],
    registry=registry,
)
ask_guard_events_total = Counter(
    "ask_guard_events_total",
    "Eventos de guardrail de la caja",
    ["guard", "reason"],
    registry=registry,
)
ask_latency_seconds = Histogram(
    "ask_latency_seconds",
    "Latencia de la caja de peticiones",
    registry=registry,
)
ask_tokens_total = Counter(
    "ask_tokens_total",
    "Tokens de la caja por dirección: input, output, cache_read y cache_write",
    ["direction"],
    registry=registry,
)
ask_cost_dollars_total = Counter(
    "ask_cost_dollars_total",
    "Coste de la caja en dólares",
    registry=registry,
)
ask_topic_doubtful_total = Counter(
    "ask_topic_doubtful_total",
    "Peticiones que las reglas del filtro de tema no deciden, por quién decide",
    ["decided_by"],
    registry=registry,
)


class PrometheusAskMetrics:
    def count(self, outcome: str) -> None:
        ask_requests_total.labels(outcome).inc()

    def guard_event(self, guard: str, reason: str) -> None:
        ask_guard_events_total.labels(guard, reason).inc()

    def latency(self, seconds: float) -> None:
        ask_latency_seconds.observe(seconds)

    def tokens_and_cost(
        self,
        input_tokens: int,
        output_tokens: int,
        cost: float,
        cache_read_tokens: int = 0,
        cache_write_tokens: int = 0,
    ) -> None:
        # `input` son los tokens de entrada sin caché; los leídos y escritos en caché van aparte.
        ask_tokens_total.labels("input").inc(input_tokens)
        ask_tokens_total.labels("output").inc(output_tokens)
        ask_tokens_total.labels("cache_read").inc(cache_read_tokens)
        ask_tokens_total.labels("cache_write").inc(cache_write_tokens)
        ask_cost_dollars_total.inc(cost)
