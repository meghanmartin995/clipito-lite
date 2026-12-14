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


class PrometheusAskMetrics:
    def count(self, outcome: str) -> None:
        ask_requests_total.labels(outcome).inc()

    def guard_event(self, guard: str, reason: str) -> None:
        ask_guard_events_total.labels(guard, reason).inc()

    def latency(self, seconds: float) -> None:
        ask_latency_seconds.observe(seconds)
