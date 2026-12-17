"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import logging
import math
import os
import re
import sys
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from datetime import UTC, date, datetime
from functools import lru_cache
from types import ModuleType
from typing import TYPE_CHECKING

from api.ask.application import AnswerAsk
from api.ask.domain import (
    DAILY_LIMIT_APP,
    DAILY_LIMIT_PER_CLIENT,
    DAILY_LIMIT_PER_IP,
    DAILY_QUESTION_LIMIT,
    DEFAULT_MODEL_CHOICE,
    FALLBACK_MODEL_CHOICE,
    MONTHLY_BUDGET_USD,
    DailyLimits,
    is_budget_exhausted,
    month_of,
)
from api.ask.infrastructure.counter_usage import APP_KEY, CounterSpend, CounterUsage
from api.ask.infrastructure.fake_model import FakeModel
from api.ask.infrastructure.guards import GuardsAdapter, load_pii
from api.ask.infrastructure.metrics import (
    PrometheusAskMetrics,
    ask_topic_doubtful_total,
)
from api.ask.infrastructure.prompts import PROMPT_VERSION, PROMPTS
from api.counters import Counters, counters_from_env

if TYPE_CHECKING:
    from api.ask.infrastructure.anthropic_model import ClaudeModel
    from api.ask.infrastructure.ollama_model import OllamaModel

logger = logging.getLogger(__name__)

# Peticiones del mes que las reglas del filtro de tema no deciden (`/healthz/details`).
DOUBTFUL = ("topic.doubtful", APP_KEY)


def _anthropic() -> ModuleType:
    """El adaptador de Anthropic, importado la primera vez que hace falta: su SDK tarda en cargar."""
    from api.ask.infrastructure import anthropic_model

    return anthropic_model


def build_client(api_key: str):
    """Cliente de Anthropic; los tests lo sustituyen aquí."""
    return _anthropic().build_client(api_key)

OWN_KEY_LIMIT = 100
PRODUCTION_ENVIRONMENT = "production"
# Formato de entorno que acepta Langfuse: minúsculas, cifras, `-` y `_`, sin `langfuse` delante.
_ENVIRONMENT_PATTERN = re.compile(r"^(?!langfuse)[a-z0-9_-]{1,40}$")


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
        questions=_limit_from_env(environ, "ASK_QUESTION_LIMIT", DAILY_QUESTION_LIMIT),
    )


def own_key_limits_from_env(environ: Mapping[str, str]) -> DailyLimits:
    """Límite de la clave propia por persona y por IP; la app no tiene tope propio."""
    limit = _limit_from_env(environ, "ASK_OWN_KEY_LIMIT", OWN_KEY_LIMIT)
    questions = _limit_from_env(environ, "ASK_QUESTION_LIMIT", DAILY_QUESTION_LIMIT)
    return DailyLimits(client=limit, ip=limit, app=sys.maxsize, questions=questions)


def monthly_budget_from_env(environ: Mapping[str, str]) -> float:
    raw = (environ.get("ASK_MONTHLY_BUDGET_USD") or "").strip()
    if not raw:
        return MONTHLY_BUDGET_USD
    try:
        value = float(raw)
    except ValueError:
        value = 0.0
    if not math.isfinite(value) or value <= 0:
        logger.warning(
            "ASK_MONTHLY_BUDGET_USD no es un número mayor que 0: se usa %s",
            MONTHLY_BUDGET_USD,
        )
        return MONTHLY_BUDGET_USD
    return value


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


# Variable de entorno del id de Anthropic de cada modelo que se elige en la caja.
MODEL_ENV = {"sonnet": "ANTHROPIC_MODEL_SONNET", "haiku": "ANTHROPIC_MODEL_HAIKU"}


def anthropic_model_from_env(
    environ: Mapping[str, str], choice: str = FALLBACK_MODEL_CHOICE
) -> str:
    """Id de Anthropic de `sonnet` o `haiku`: el de su variable si tiene precio en la tabla
    de costes; si no, el de por defecto (`claude-sonnet-5-5` o `claude-haiku-5-5`)."""
    anthropic_model = _anthropic()
    default = {"sonnet": anthropic_model.SONNET, "haiku": anthropic_model.HAIKU}[choice]
    name = MODEL_ENV[choice]
    raw = (environ.get(name) or "").strip()
    if not raw:
        return default
    if raw not in anthropic_model.PRICES_PER_MTOK:
        logger.warning("%s no admitido: se usa %s", name, default)
        return default
    return raw


def tracing_environment_from_env(environ: Mapping[str, str]) -> str:
    """Entorno de Langfuse del proceso: la variable si es válida; si no, por dónde corre."""
    raw = (environ.get("LANGFUSE_TRACING_ENVIRONMENT") or "").strip()
    if raw:
        if _ENVIRONMENT_PATTERN.match(raw):
            return raw
        logger.warning(
            "LANGFUSE_TRACING_ENVIRONMENT no es un entorno válido de Langfuse: se ignora"
        )
    production = "RENDER" in environ or (
        (environ.get("APP_ENV") or "").strip().lower() == PRODUCTION_ENVIRONMENT
    )
    if production:
        return PRODUCTION_ENVIRONMENT
    # Langfuse se importa aquí y no al arrancar: su SDK tarda en cargar.
    from api.ask.infrastructure.langfuse_tracer import DEFAULT_ENVIRONMENT

    return DEFAULT_ENVIRONMENT


def model_from_env(
    environ: Mapping[str, str],
) -> ClaudeModel | OllamaModel | FakeModel:
    """Con `ASK_MODEL=fake`, el simulado; con `ANTHROPIC_API_KEY`, Claude; sin ella, Ollama."""
    prompt_version = prompt_version_from_env(environ)
    selected = (environ.get("ASK_MODEL") or "").strip()
    if selected == "fake":
        logger.warning(
            "ASK_MODEL=fake: la caja usa el modelo simulado, solo para pruebas de carga"
        )
        return FakeModel(prompt_version=prompt_version)
    if selected:
        logger.warning(
            "ASK_MODEL no admitido: se ignora y se elige el modelo por la clave"
        )
    api_key = (environ.get("ANTHROPIC_API_KEY") or "").strip()
    if api_key:
        return _anthropic().ClaudeModel(
            build_client(api_key),
            prompt_version=prompt_version,
            model=anthropic_model_from_env(environ),
        )
    # Usa piezas del adaptador de Anthropic: también se importa solo cuando hace falta.
    from api.ask.infrastructure.ollama_model import OllamaModel

    return OllamaModel(environ.get("OLLAMA_URL"), prompt_version=prompt_version)


def model_choices(
    haiku: object, environ: Mapping[str, str]
) -> dict[str, ClaudeModel] | None:
    """Los modelos que se eligen en la caja, con el mismo cliente: el Haiku que llega y un
    Sonnet. `None` si el modelo no es Claude (Ollama o el simulado): responde siempre él."""
    anthropic_model = _anthropic()
    if not isinstance(haiku, anthropic_model.ClaudeModel):
        return None
    sonnet = anthropic_model.ClaudeModel(
        haiku.client,
        prompt_version=haiku.prompt_version,
        model=anthropic_model_from_env(environ, "sonnet"),
    )
    return {"sonnet": sonnet, "haiku": haiku}


@lru_cache(maxsize=1)
def _topic_counters() -> Counters:
    return counters_from_env(os.environ)


def count_doubtful(verdict: dict) -> None:
    """Cuenta una petición que las reglas no deciden: métrica, log sin el texto y contador del mes.

    Sin Ollama (producción) la deja pasar al planificador, cuyo prompt y el chequeo de salida
    frenan lo ajeno; con Ollama decide él.
    """
    decided_by = "ollama" if verdict.get("source") == "ollama" else "planner"
    ask_topic_doubtful_total.labels(decided_by).inc()
    logger.info("Filtro de tema: petición dudosa, decide %s", decided_by)
    month = month_of(SystemClock().today()).strftime("%Y-%m")
    try:
        _topic_counters().add(month, [DOUBTFUL])
    except Exception:  # noqa: BLE001 - contar no debe cambiar la respuesta
        logger.warning("No se pudo contar la petición dudosa")


def doubtful_this_month() -> int:
    month = month_of(SystemClock().today()).strftime("%Y-%m")
    return int(_topic_counters().read(month, [DOUBTFUL])[0])


@lru_cache(maxsize=1)
def _shared_parts() -> dict[str, object]:
    """Piezas que comparten las peticiones con clave del servidor y con clave propia."""
    # Langfuse se importa aquí y no al arrancar: su SDK también tarda en cargar.
    from api.ask.infrastructure.langfuse_tracer import build_tracer

    return {
        "guards": GuardsAdapter(on_doubtful=count_doubtful),
        "tracer": build_tracer(
            os.environ.get("LANGFUSE_PUBLIC_KEY"),
            os.environ.get("LANGFUSE_SECRET_KEY"),
            os.environ.get("LANGFUSE_HOST"),
            tracing_environment_from_env(os.environ),
        ),
        "metrics": PrometheusAskMetrics(),
        "clock": SystemClock(),
    }


@lru_cache(maxsize=1)
def _own_key_usage() -> CounterUsage:
    return CounterUsage(counters_from_env(os.environ), prefix="ask_own")


@lru_cache(maxsize=1)
def _spend() -> CounterSpend:
    return CounterSpend(counters_from_env(os.environ))


@lru_cache(maxsize=1)
def get_answer_ask() -> AnswerAsk:
    model = model_from_env(os.environ)
    models = model_choices(model, os.environ)
    return AnswerAsk(
        # Sin elección, responde el de por defecto (Haiku); traduce siempre Haiku.
        model=models[DEFAULT_MODEL_CHOICE] if models else model,
        models=models,
        translator=model,
        usage=CounterUsage(counters_from_env(os.environ)),
        limits=daily_limits_from_env(os.environ),
        spend=_spend(),
        budget=monthly_budget_from_env(os.environ),
        **_shared_parts(),
    )


@contextmanager
def own_key_answer_ask(api_key: str) -> Iterator[AnswerAsk]:
    """Caso de uso con un cliente de Anthropic de la clave propia, cerrado al salir."""
    client = build_client(api_key)
    try:
        model = _anthropic().ClaudeModel(
            client,
            prompt_version=prompt_version_from_env(os.environ),
            model=anthropic_model_from_env(os.environ),
        )
        models = model_choices(model, os.environ)
        yield AnswerAsk(
            model=models[DEFAULT_MODEL_CHOICE] if models else model,
            models=models,
            translator=model,
            usage=_own_key_usage(),
            limits=own_key_limits_from_env(os.environ),
            **_shared_parts(),
        )
    finally:
        try:
            client.close()
        except Exception:  # noqa: BLE001 - cerrar no debe cambiar la respuesta
            # Sin el detalle del error: podría repetir datos de la petición.
            logger.warning("No se pudo cerrar el cliente de la clave propia")


def ai_status() -> str:
    """`ok`, `budget_exhausted` o `not_configured` (sin `ANTHROPIC_API_KEY`), sin cantidades."""
    if not (os.environ.get("ANTHROPIC_API_KEY") or "").strip():
        return "not_configured"
    spend = _spend().find(month_of(SystemClock().today()))
    if is_budget_exhausted(spend, monthly_budget_from_env(os.environ)):
        return "budget_exhausted"
    # La pausa tras un 429 o un error de crédito vive en el caso de uso; solo si ya existe.
    if get_answer_ask.cache_info().currsize and get_answer_ask().is_paused():
        return "budget_exhausted"
    return "ok"


def warm_up() -> None:
    """Carga lo que tarda de la caja (SDK de Anthropic, Langfuse, Presidio y spaCy) antes de la primera petición."""
    started = time.perf_counter()
    try:
        get_answer_ask()
        load_pii()
    except Exception:  # noqa: BLE001 - la petición volverá a intentarlo y dirá su error
        logger.warning("No se pudo precargar la caja de peticiones")
        return
    logger.info("Caja de peticiones precargada en %.1f s", time.perf_counter() - started)


# Mapa de huecos y respuestas guiadas (#224): Claude Sonnet 5.5 con la clave del servidor o la propia.
def _field_model(client):
    from api.ask.infrastructure.field_model import FieldModelAdapter

    return FieldModelAdapter(client)


def fields_unavailable() -> bool:
    """Sin `ANTHROPIC_API_KEY` no hay modelo que lea el documento: la web usa las reglas."""
    return not (os.environ.get("ANTHROPIC_API_KEY") or "").strip()


@lru_cache(maxsize=1)
def _server_field_model():
    api_key = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
    return _field_model(build_client(api_key)) if api_key else None


def get_map_fields():
    from api.ask.fields_application import MapFields

    return MapFields(get_answer_ask(), _server_field_model())


def get_answer_fields():
    from api.ask.fields_application import AnswerFields

    return AnswerFields(get_answer_ask(), _server_field_model())


@contextmanager
def own_key_fields(api_key: str):
    """Los dos casos de uso con un cliente de la clave propia y sus límites, cerrado al salir."""
    from api.ask.fields_application import AnswerFields, MapFields

    client = build_client(api_key)
    try:
        meter = AnswerAsk(
            model=_anthropic().HaikuModel(
                client,
                prompt_version=prompt_version_from_env(os.environ),
                model=anthropic_model_from_env(os.environ),
            ),
            usage=_own_key_usage(),
            limits=own_key_limits_from_env(os.environ),
            **_shared_parts(),
        )
        model = _field_model(client)
        yield MapFields(meter, model), AnswerFields(meter, model)
    finally:
        try:
            client.close()
        except Exception:  # noqa: BLE001 - cerrar no debe cambiar la respuesta
            logger.warning("No se pudo cerrar el cliente de la clave propia")


# Datos de una imagen adjunta en el chat de Rellenar: Claude Haiku 5.5, con la clave del servidor o la propia.
def _details_model(client):
    from api.ask.infrastructure.field_model import DETAILS_MODEL, FieldModelAdapter

    return FieldModelAdapter(client, model=DETAILS_MODEL)


@lru_cache(maxsize=1)
def _server_details_model():
    api_key = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
    return _details_model(build_client(api_key)) if api_key else None


def get_read_details():
    from api.ask.details_application import ReadDetails

    return ReadDetails(get_answer_ask(), _server_details_model())


@contextmanager
def own_key_read_details(api_key: str):
    """El caso de uso con un cliente de la clave propia y sus límites, cerrado al salir."""
    from api.ask.details_application import ReadDetails

    client = build_client(api_key)
    try:
        meter = AnswerAsk(
            model=_anthropic().HaikuModel(
                client,
                prompt_version=prompt_version_from_env(os.environ),
                model=anthropic_model_from_env(os.environ),
            ),
            usage=_own_key_usage(),
            limits=own_key_limits_from_env(os.environ),
            **_shared_parts(),
        )
        yield ReadDetails(meter, _details_model(client))
    finally:
        try:
            client.close()
        except Exception:  # noqa: BLE001 - cerrar no debe cambiar la respuesta
            logger.warning("No se pudo cerrar el cliente de la clave propia")
