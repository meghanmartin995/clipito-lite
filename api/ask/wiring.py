"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import os
import time
from datetime import UTC, date, datetime
from functools import lru_cache

from api.ask.application import AnswerAsk
from api.ask.infrastructure.anthropic_model import HaikuModel, build_client
from api.ask.infrastructure.guards import GuardsAdapter
from api.ask.infrastructure.langfuse_tracer import build_tracer
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.infrastructure.metrics import PrometheusAskMetrics


class SystemClock:
    def today(self) -> date:
        return datetime.now(UTC).date()

    def elapsed(self) -> float:
        return time.perf_counter()


@lru_cache(maxsize=1)
def get_answer_ask() -> AnswerAsk:
    return AnswerAsk(
        guards=GuardsAdapter(),
        model=HaikuModel(build_client(os.environ.get("ANTHROPIC_API_KEY"))),
        usage=MemoryUsage(),
        tracer=build_tracer(
            os.environ.get("LANGFUSE_PUBLIC_KEY"),
            os.environ.get("LANGFUSE_SECRET_KEY"),
            os.environ.get("LANGFUSE_HOST"),
        ),
        metrics=PrometheusAskMetrics(),
        clock=SystemClock(),
    )
