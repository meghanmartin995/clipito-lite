"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import logging
import os
import time
from collections.abc import Mapping
from datetime import UTC, date, datetime
from functools import lru_cache

from api.ask.application import ActionModel, AnswerAsk
from api.ask.domain import (
    DAILY_LIMIT_APP,
    DAILY_LIMIT_PER_CLIENT,
    DAILY_LIMIT_PER_IP,
    DailyLimits,
)
from api.ask.infrastructure import anthropic_model
from api.ask.infrastructure.anthropic_model import HaikuModel, build_client
from api.ask.infrastructure.guards import GuardsAdapter
from api.ask.infrastructure.langfuse_tracer import build_tracer
from api.ask.infrastructure.memory_usage import MemoryUsage
from api.ask.infrastructure.metrics import PrometheusAskMetrics
from api.ask.infrastructure.ollama_model import OllamaModel
from api.ask.infrastructure.prompts import PROMPT_VERSION, PROMPTS

logger = logging.getLogger(__name__)


class SystemClock:
    def today(self) -> date:
        return datetime.now(UTC).date()

    def elapsed(self) -> float:
        return time.perf_counter()


def _limit_from_env(environ: Mapping[str, str], name: str, default: int) -> int:
    raw = (environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        value = 0
    if value < 1:
        logger.warning("%s no es un entero mayor que 0: se usa %d", name, default)
        return default
    return value


def daily_limits_from_env(environ: Mapping[str, str]) -> DailyLimits:
    return DailyLimits(
        client=_limit_from_env(environ, "ASK_LIMIT_PER_CLIENT", DAILY_LIMIT_PER_CLIENT),
        ip=_limit_from_env(environ, "ASK_LIMIT_PER_IP", DAILY_LIMIT_PER_IP),
        app=_limit_from_env(environ, "ASK_LIMIT_APP", DAILY_LIMIT_APP),
    )


def prompt_version_from_env(environ: Mapping[str, str]) -> str:
    raw = (environ.get("PROMPT_VERSION") or "").strip()
    if not raw:
        return PROMPT_VERSION
    if raw not in PROMPTS:
        logger.warning(
            "PROMPT_VERSION desconocida: se usa la versión por defecto %s",
            PROMPT_VERSION,
        )
        return PROMPT_VERSION
    return raw


def anthropic_model_from_env(environ: Mapping[str, str]) -> str:
    raw = (environ.get("ANTHROPIC_MODEL") or "").strip()
    if not raw:
        return anthropic_model.MODEL
    if raw not in anthropic_model.PRICES_PER_MTOK:
        logger.warning("ANTHROPIC_MODEL no admitido: se usa %s", anthropic_model.MODEL)
        return anthropic_model.MODEL
    return raw


def model_from_env(environ: Mapping[str, str]) -> ActionModel:
    """Con `ANTHROPIC_API_KEY`, Claude; sin ella, el modelo gratis de Ollama."""
    prompt_version = prompt_version_from_env(environ)
    api_key = (environ.get("ANTHROPIC_API_KEY") or "").strip()
    if api_key:
        return HaikuModel(
            build_client(api_key),
            prompt_version=prompt_version,
            model=anthropic_model_from_env(environ),
        )
    return OllamaModel(environ.get("OLLAMA_URL"), prompt_version=prompt_version)


@lru_cache(maxsize=1)
def get_answer_ask() -> AnswerAsk:
    return AnswerAsk(
        guards=GuardsAdapter(),
        model=model_from_env(os.environ),
        usage=MemoryUsage(),
        tracer=build_tracer(
            os.environ.get("LANGFUSE_PUBLIC_KEY"),
            os.environ.get("LANGFUSE_SECRET_KEY"),
            os.environ.get("LANGFUSE_HOST"),
        ),
        metrics=PrometheusAskMetrics(),
        clock=SystemClock(),
        limits=daily_limits_from_env(os.environ),
    )
