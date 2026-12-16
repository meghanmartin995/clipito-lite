"""Genera `docs/ai-usage.md` con el uso de IA de la caja de peticiones.

Uso, desde la raíz del repositorio:

    python scripts/ai_usage_report.py
    python scripts/ai_usage_report.py --since 2026-12-09 --until 2026-12-15
    python scripts/ai_usage_report.py --output ruta/informe.md

Lee Langfuse por su API pública con `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`
y `LANGFUSE_HOST`, del entorno o del `.env` de la raíz. El informe solo lleva
agregados, también por origen (demo, desarrollo, evaluación y pruebas de carga);
las ventanas de las pruebas de carga salen de `loadtest/results/`.

Códigos de salida: 0 informe escrito; 1 Langfuse falló; 2 faltan claves o el
periodo no es válido.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from collections import Counter
from collections.abc import Callable, MutableMapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT = ROOT / "docs" / "ai-usage.md"

DEFAULT_LANGFUSE_HOST = "https://cloud.langfuse.com"
FIRST_DAY = "2026-12-09"
BUDGET_DOLLARS = 10.0

PAGE_LIMIT = 1000
SCORES_PAGE_LIMIT = 100
OBSERVATION_FIELDS = "core,basic,metadata,usage,metrics"
LANGFUSE_TIMEOUT = 30.0
# Límite de peticiones de Langfuse (429): tope de espera, espera por defecto y reintentos.
RETRY_AFTER_MAX = 60.0
RETRY_AFTER_DEFAULT = 10.0
RATE_LIMIT_RETRIES = 5
SCORES_FALLBACK_CODES = (404, 405, 410)

EXIT_OK = 0
EXIT_LANGFUSE = 1
EXIT_USAGE = 2

BUILD_START = "<!-- build-usage:start -->"
BUILD_END = "<!-- build-usage:end -->"
ASK_COST_START = "<!-- ask-cost:start -->"
ASK_COST_END = "<!-- ask-cost:end -->"
ASK_COST_PENDING = "Pendiente de rellenar con la medición del coste por petición."
BUILD_PENDING = (
    "Pendiente de rellenar con las cifras de los agentes que construyeron el proyecto."
)
NO_MODEL_OUTCOMES = ("blocked", "limited")
# Observaciones de la llamada al modelo: `llm` desde #216; `haiku` en las trazas anteriores.
GENERATION_NAMES = ("llm", "haiku")

# Origen de cada traza. Desde la issue 104 la API pone el `environment` de Langfuse:
# `production` en Render, `eval` y `loadtest` por el prefijo del `X-Client-Id` y
# `development` (o el de `LANGFUSE_TRACING_ENVIRONMENT`) en local. Las trazas anteriores
# llevan `default` y se separan por `userId`, por las ventanas de `loadtest/results/` y por
# el proceso de la API (`service.instance.id`): uno que atendió la evaluación era local.
ORIGIN_DEMO = "demo"
ORIGIN_DEVELOPMENT = "development"
ORIGIN_EVAL = "eval"
ORIGIN_LOADTEST = "loadtest"
ORIGIN_UNKNOWN = "unknown"
ORIGINS = (
    ORIGIN_DEMO,
    ORIGIN_DEVELOPMENT,
    ORIGIN_EVAL,
    ORIGIN_LOADTEST,
    ORIGIN_UNKNOWN,
)
ORIGIN_LABELS = {
    ORIGIN_DEMO: "Demo en Render (`production`)",
    ORIGIN_DEVELOPMENT: "Desarrollo local",
    ORIGIN_EVAL: "Evaluación (`evals/run.py`)",
    ORIGIN_LOADTEST: "Pruebas de carga (`loadtest/run.py`)",
    ORIGIN_UNKNOWN: "Sin etiqueta: posible demo (o local con el Python de Render)",
}
DAY_LABELS = {
    ORIGIN_DEMO: "Demo",
    ORIGIN_DEVELOPMENT: "Desarrollo",
    ORIGIN_EVAL: "Evaluación",
    ORIGIN_LOADTEST: "Carga",
    ORIGIN_UNKNOWN: "Sin etiqueta",
}
ENVIRONMENT_ORIGINS = {
    "production": ORIGIN_DEMO,
    "eval": ORIGIN_EVAL,
    "loadtest": ORIGIN_LOADTEST,
}
# Entornos sin origen propio: el de antes de la issue 104 y el de los experimentos del SDK.
UNTAGGED_ENVIRONMENTS = ("", "default", "sdk-experiment")
USER_PREFIX_ORIGINS = {"eval-": ORIGIN_EVAL, "loadtest-": ORIGIN_LOADTEST}
INSTANCE_KEY = "resourceAttributes.service.instance.id"
SERVICE_KEY = "resourceAttributes.service.name"
# Nombre de servicio de OpenTelemetry de la API en Render: la imagen de `api/Dockerfile`
# (python:3.12.8-slim) arranca uvicorn con python3.12. Una traza anterior a la etiqueta cuyo
# proceso dice otro Python no viene de Render.
RENDER_SERVICE_NAME = "unknown_service:python3.12"
# Solo las corridas reales y las sondas dejan trazas sin etiqueta: la sonda contra la API de
# Render anterior a la etiqueta. Las simuladas se lanzan sin claves de Langfuse.
WINDOW_MODES = ("real", "probe")
# Margen de las ventanas de carga: los relojes de quien lanza y de la API no van iguales.
WINDOW_MARGIN = timedelta(seconds=10)
UNKNOWN_VERSION = "desconocida"
UNAVAILABLE = "no disponible"
REGENERATE_COMMAND = "python scripts/ai_usage_report.py"
ACTION_FILE = ".github/workflows/ai-usage.yml"


class LangfuseError(Exception):
    """Fallo de Langfuse con la ruta y el código, sin claves."""

    def __init__(self, path: str, status: int | None, detail: str = "") -> None:
        self.path = path
        self.status = status
        shown = (
            f"código {status}" if status is not None else (detail or "sin respuesta")
        )
        super().__init__(f"Langfuse falló en {path}: {shown}")


@dataclass(frozen=True)
class ScoresResult:
    """Puntuaciones `user_feedback`, o el código HTTP del fallo (None si no hubo respuesta)."""

    scores: list[dict[str, Any]] = field(default_factory=list)
    failed: bool = False
    status: int | None = None


@dataclass
class DayStats:
    asks: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    cost: float = 0.0
    latencies: list[float] = field(default_factory=list)
    guard_topic: int = 0
    guard_output: int = 0
    versions: Counter = field(default_factory=Counter)
    feedback_up: int = 0
    feedback_total: int = 0
    blocked: int = 0
    first_day: str | None = None
    last_day: str | None = None


@dataclass
class Report:
    since: date
    until: date
    days: dict[str, DayStats]
    total: DayStats
    reasons: Counter
    feedback: ScoresResult
    origins: dict[str, DayStats] = field(default_factory=dict)
    origin_days: dict[str, Counter] = field(default_factory=dict)


def load_env(path: Path, environ: MutableMapping[str, str]) -> None:
    """Añade a `environ` las claves de un `.env` que aún no están en él."""
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and key not in environ:
            environ[key] = value


class LangfuseReader:
    def __init__(
        self,
        host: str,
        public_key: str,
        secret_key: str,
        client: httpx.Client | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._host = (host or DEFAULT_LANGFUSE_HOST).rstrip("/")
        self._client = client or httpx.Client(timeout=LANGFUSE_TIMEOUT)
        self._auth = (public_key, secret_key)
        self._sleep = sleep

    def _call(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        for attempt in range(RATE_LIMIT_RETRIES + 1):
            try:
                response = self._client.get(
                    self._host + path, params=params, auth=self._auth
                )
            except httpx.HTTPError as error:
                raise LangfuseError(path, None, type(error).__name__) from error
            if response.status_code == 429 and attempt < RATE_LIMIT_RETRIES:
                self._sleep(_retry_delay(response.headers.get("Retry-After")))
                continue
            if response.status_code != 200:
                raise LangfuseError(path, response.status_code)
            try:
                body = response.json()
            except ValueError as error:
                raise LangfuseError(
                    path, response.status_code, "respuesta no JSON"
                ) from error
            return body if isinstance(body, dict) else {}
        raise LangfuseError(path, 429)  # pragma: no cover

    def _pages(self, path: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        cursor: str | None = None
        while True:
            page_params = dict(params)
            if cursor:
                page_params["cursor"] = cursor
            body = self._call(path, page_params)
            items.extend(body.get("data") or [])
            meta = body.get("meta") or {}
            cursor = meta.get("cursor") if isinstance(meta, dict) else None
            if not cursor:
                return items

    def find_observations(
        self, since: datetime, until: datetime
    ) -> list[dict[str, Any]]:
        return self._pages(
            "/api/public/v2/observations",
            {
                "fromStartTime": _iso(since),
                "toStartTime": _iso(until),
                "fields": OBSERVATION_FIELDS,
                "limit": PAGE_LIMIT,
            },
        )

    def find_feedback_scores(self, since: datetime, until: datetime) -> ScoresResult:
        params = {
            "name": "user_feedback",
            "fromTimestamp": _iso(since),
            "toTimestamp": _iso(until),
            "limit": SCORES_PAGE_LIMIT,
        }
        try:
            return ScoresResult(self._pages("/api/public/v3/scores", params))
        except LangfuseError as error:
            if error.status not in SCORES_FALLBACK_CODES:
                return ScoresResult(failed=True, status=error.status)
        try:
            return ScoresResult(self._legacy_scores(params))
        except LangfuseError as error:
            return ScoresResult(failed=True, status=error.status)

    def _legacy_scores(self, params: dict[str, Any]) -> list[dict[str, Any]]:
        path = "/api/public/v2/scores"
        items: list[dict[str, Any]] = []
        cursor: str | None = None
        page = 1
        while True:
            page_params = dict(params)
            if cursor:
                page_params["cursor"] = cursor
            else:
                page_params["page"] = page
            body = self._call(path, page_params)
            items.extend(body.get("data") or [])
            meta = body.get("meta") or {}
            cursor = meta.get("cursor")
            if cursor:
                continue
            if page >= int(meta.get("totalPages") or 1):
                return items
            page += 1


def _retry_delay(header: str | None) -> float:
    try:
        seconds = float(header) if header is not None else RETRY_AFTER_DEFAULT
    except ValueError:
        return RETRY_AFTER_DEFAULT
    if not math.isfinite(seconds) or seconds < 0:
        return RETRY_AFTER_DEFAULT
    return min(seconds, RETRY_AFTER_MAX)


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _parse_time(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _metadata(observation: dict[str, Any]) -> dict[str, Any]:
    value = observation.get("metadata")
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return {}
    return value if isinstance(value, dict) else {}


def _number(*values: Any) -> float:
    for value in values:
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)) and math.isfinite(value):
            return float(value)
    return 0.0


def _tokens(observation: dict[str, Any]) -> tuple[int, int, int, int]:
    """Entrada, salida, lectura de caché y escritura de caché; lo ausente cuenta 0."""
    usage = observation.get("usageDetails")
    usage = usage if isinstance(usage, dict) else {}
    return (
        int(_number(usage.get("input"), observation.get("inputUsage"))),
        int(_number(usage.get("output"), observation.get("outputUsage"))),
        int(_number(usage.get("cache_read_input_tokens"))),
        int(_number(usage.get("cache_creation_input_tokens"))),
    )


def _cost(observation: dict[str, Any]) -> float:
    details = observation.get("costDetails")
    details = details if isinstance(details, dict) else {}
    return _number(observation.get("totalCost"), details.get("total"))


def _latency(observation: dict[str, Any]) -> float | None:
    # `latency` de Langfuse es la duración del span, que la API cierra al instante;
    # la latencia real de la petición va en `metadata.latency_seconds`.
    for value in (
        _metadata(observation).get("latency_seconds"),
        observation.get("latency"),
    ):
        if (
            isinstance(value, (int, float))
            and not isinstance(value, bool)
            and value >= 0
        ):
            return float(value)
    return None


def percentile(values: list[float], p: float) -> float | None:
    """Rango más cercano: el valor en la posición `ceil(p × n)` de la lista ordenada."""
    if not values:
        return None
    ordered = sorted(values)
    rank = max(1, math.ceil(p * len(ordered)))
    return ordered[min(rank, len(ordered)) - 1]


Window = tuple[datetime, datetime]


def load_test_windows(results_dir: Path) -> list[Window]:
    """Inicio y fin de cada corrida guardada en `loadtest/results/`, con margen."""
    windows: list[Window] = []
    for path in sorted(results_dir.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict) or data.get("mode") not in WINDOW_MODES:
            continue
        # Una sonda sin peticiones a /api/ask no deja trazas.
        if data.get("mode") == "probe" and data.get("asks") == 0:
            continue
        start = _parse_time(data.get("started_at"))
        if start is None:
            continue
        end = _parse_time(data.get("finished_at"))
        if end is None:
            seconds = _number(data.get("duration_seconds"))
            end = start + timedelta(seconds=seconds)
        windows.append((start - WINDOW_MARGIN, end + WINDOW_MARGIN))
    return windows


def _environment_origin(environment: str) -> str | None:
    if environment in UNTAGGED_ENVIRONMENTS:
        return None
    return ENVIRONMENT_ORIGINS.get(environment, ORIGIN_DEVELOPMENT)


def _user_origin(user_id: Any) -> str | None:
    if not isinstance(user_id, str):
        return None
    for prefix, origin in USER_PREFIX_ORIGINS.items():
        if user_id.startswith(prefix):
            return origin
    return None


def classify_traces(
    observations: list[dict[str, Any]], windows: list[Window] | tuple = ()
) -> dict[str, str]:
    """Origen de cada traza por su id: entorno, `userId`, ventana de carga o proceso."""
    found: dict[str, str] = {}
    pending: dict[str, tuple[datetime | None, str | None, str | None]] = {}
    eval_instances: set[str] = set()
    for observation in observations:
        trace_id = observation.get("traceId")
        if not isinstance(trace_id, str) or trace_id in found:
            continue
        metadata = _metadata(observation)
        instance = metadata.get(INSTANCE_KEY)
        instance = instance if isinstance(instance, str) and instance else None
        service = metadata.get(SERVICE_KEY)
        service = service if isinstance(service, str) and service else None
        origin = _environment_origin(
            str(observation.get("environment") or "")
        ) or _user_origin(observation.get("userId"))
        if origin:
            found[trace_id] = origin
            pending.pop(trace_id, None)
            if origin == ORIGIN_EVAL and instance:
                eval_instances.add(instance)
            continue
        start = _parse_time(observation.get("startTime"))
        previous = pending.get(trace_id)
        if previous is None or (previous[1] is None and instance):
            pending[trace_id] = (start, instance, service)
    for trace_id, (start, instance, service) in pending.items():
        if start is not None and any(a <= start <= b for a, b in windows):
            found[trace_id] = ORIGIN_LOADTEST
        elif instance in eval_instances or (
            service is not None and service != RENDER_SERVICE_NAME
        ):
            found[trace_id] = ORIGIN_DEVELOPMENT
        else:
            found[trace_id] = ORIGIN_UNKNOWN
    return found


def summarize(
    observations: list[dict[str, Any]],
    feedback: ScoresResult,
    since: date,
    until: date,
    windows: list[Window] | tuple = (),
) -> Report:
    days: dict[str, DayStats] = {}
    total = DayStats()
    reasons: Counter = Counter()
    origin_of = classify_traces(observations, windows)
    origins: dict[str, DayStats] = {}
    origin_days: dict[str, Counter] = {}

    def day_of(moment: datetime | None) -> date | None:
        if moment is None:
            return None
        day = moment.astimezone(UTC).date()
        return day if since <= day <= until else None

    def stats_for(day: date) -> tuple[DayStats, ...]:
        return days.setdefault(day.isoformat(), DayStats()), total

    for observation in observations:
        day = day_of(_parse_time(observation.get("startTime")))
        if day is None:
            continue
        name = observation.get("name")
        metadata = _metadata(observation)
        origin = origin_of.get(str(observation.get("traceId")), ORIGIN_UNKNOWN)
        origin_stats = origins.setdefault(origin, DayStats())
        if name == "ask":
            origin_days.setdefault(day.isoformat(), Counter())[origin] += 1
            key = day.isoformat()
            if origin_stats.first_day is None or key < origin_stats.first_day:
                origin_stats.first_day = key
            if origin_stats.last_day is None or key > origin_stats.last_day:
                origin_stats.last_day = key
        for stats in (*stats_for(day), origin_stats):
            if name == "ask":
                stats.asks += 1
                if metadata.get("outcome") == "blocked":
                    stats.blocked += 1
                stats.versions[
                    str(metadata.get("prompt_version") or UNKNOWN_VERSION)
                ] += 1
                latency = _latency(observation)
                # La latencia solo cuenta las peticiones que llegaron al modelo.
                if (
                    latency is not None
                    and metadata.get("outcome") not in NO_MODEL_OUTCOMES
                ):
                    stats.latencies.append(latency)
            elif name in GENERATION_NAMES:
                tokens_in, tokens_out, cache_read, cache_write = _tokens(observation)
                stats.input_tokens += tokens_in
                stats.output_tokens += tokens_out
                stats.cache_read_tokens += cache_read
                stats.cache_write_tokens += cache_write
                stats.cost += _cost(observation)
            elif name == "guard_topic":
                stats.guard_topic += 1
            elif name == "guard_output":
                stats.guard_output += 1
        if name in ("guard_topic", "guard_output"):
            reasons[(name, str(metadata.get("reason") or "sin motivo"))] += 1

    for score in feedback.scores:
        day = day_of(_parse_time(score.get("timestamp")))
        if day is None:
            continue
        for stats in stats_for(day):
            stats.feedback_total += 1
            if _number(score.get("value")) == 1:
                stats.feedback_up += 1

    # Una fila por día con alguna petición.
    days = {key: stats for key, stats in days.items() if stats.asks}
    origins = {
        key: origins[key] for key in ORIGINS if key in origins and origins[key].asks
    }
    return Report(
        since,
        until,
        dict(sorted(days.items())),
        total,
        reasons,
        feedback,
        origins,
        dict(sorted(origin_days.items())),
    )


def _money(value: float) -> str:
    return f"{value:.4f} $"


def _seconds(value: float | None) -> str:
    return UNAVAILABLE if value is None else f"{value:.2f} s"


def _rate(stats: DayStats) -> str:
    if not stats.feedback_total:
        return "—"
    return f"{stats.feedback_up / stats.feedback_total:.0%} ({stats.feedback_up}/{stats.feedback_total})"


def render_report(
    report: Report,
    build_usage: str | None,
    generated_at: datetime,
    *,
    ask_cost: str | None = None,
) -> str:
    total = report.total
    spent = total.cost
    lines = [
        "# Uso de IA",
        "",
        (
            f"Generado el {generated_at.astimezone(UTC):%Y-%m-%d %H:%M} UTC. "
            f"Periodo: {report.since.isoformat()} a {report.until.isoformat()} "
            "(UTC, los dos días incluidos)."
        ),
        "",
        (
            f"Se regenera con `{REGENERATE_COMMAND}` desde la raíz del repositorio, o con la "
            f"Action `{ACTION_FILE}`, que se lanza a mano y abre una pull request contra `staging`."
        ),
        "",
        "## Caja de peticiones",
        "",
        *_origin_lines(report),
        "### Total",
        "",
        "Todas las trazas del periodo, de todos los orígenes.",
        "",
        "| Métrica | Valor |",
        "| --- | --- |",
        f"| Peticiones | {total.asks} |",
        f"| Tokens de entrada | {total.input_tokens} |",
        f"| Tokens de entrada leídos de caché | {total.cache_read_tokens} |",
        f"| Tokens de entrada escritos en caché | {total.cache_write_tokens} |",
        f"| Tokens de salida | {total.output_tokens} |",
        f"| Coste | {_money(spent)} |",
        f"| Latencia p50 | {_seconds(percentile(total.latencies, 0.5))} |",
        f"| Latencia p95 | {_seconds(percentile(total.latencies, 0.95))} |",
        f"| Bloqueos del filtro de tema (`guard_topic`) | {total.guard_topic} |",
        f"| Acciones descartadas por la salida (`guard_output`) | {total.guard_output} |",
        (
            f"| Gasto frente al tope de {BUDGET_DOLLARS:.0f} $ | {_money(spent)} "
            f"({spent / BUDGET_DOLLARS:.2%}); quedan {_money(max(BUDGET_DOLLARS - spent, 0.0))} |"
        ),
        f"| Tasa de 👍 | {_feedback_text(report)} |",
        "",
        (
            "La latencia p50 y p95 es la de las peticiones que llegaron al modelo; "
            "las bloqueadas por guardrail o por límite no cuentan."
        ),
        "",
        "### Bloqueos por motivo",
        "",
        "De todos los orígenes.",
        "",
    ]
    if report.reasons:
        lines += ["| Guardrail | Motivo | Eventos |", "| --- | --- | --- |"]
        for (guard, reason), count in sorted(report.reasons.items()):
            lines.append(f"| `{guard}` | `{reason}` | {count} |")
    else:
        lines.append("Sin bloqueos en el periodo.")
    lines += [
        "",
        "### Peticiones por versión del prompt",
        "",
        "De todos los orígenes.",
        "",
    ]
    if total.versions:
        lines += ["| Versión | Peticiones |", "| --- | --- |"]
        for version, count in sorted(total.versions.items()):
            lines.append(f"| `{version}` | {count} |")
    else:
        lines.append("Sin peticiones en el periodo.")
    lines += ["", "### Por día", "", "De todos los orígenes.", ""]
    if report.days:
        lines += [
            (
                "| Día | Peticiones | Tokens de entrada | Tokens de salida | Coste "
                "| Gasto acumulado | p50 | p95 | `guard_topic` | `guard_output` | 👍 |"
            ),
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ]
        cumulative = 0.0
        for day, stats in report.days.items():
            cumulative += stats.cost
            lines.append(
                f"| {day} | {stats.asks} | {stats.input_tokens} | {stats.output_tokens} "
                f"| {_money(stats.cost)} | {_money(cumulative)} "
                f"| {_seconds(percentile(stats.latencies, 0.5))} "
                f"| {_seconds(percentile(stats.latencies, 0.95))} "
                f"| {stats.guard_topic} | {stats.guard_output} | {_rate(stats)} |"
            )
    else:
        lines.append("Sin peticiones en el periodo.")
    lines += [
        "",
        "### Medición del coste por petición",
        "",
        ASK_COST_START,
        (ask_cost if ask_cost is not None else ASK_COST_PENDING).strip("\n"),
        ASK_COST_END,
        "",
        "## Uso de IA para construir el proyecto",
        "",
        BUILD_START,
        (build_usage if build_usage is not None else BUILD_PENDING).strip("\n"),
        BUILD_END,
        "",
    ]
    return "\n".join(lines)


def _share(part: int, whole: int) -> str:
    return f"{part / whole:.0%}" if whole else "—"


def _origin_lines(report: Report) -> list[str]:
    """Sección «Por origen»: tabla por origen, reglas y peticiones por día y origen."""
    lines = ["### Por origen", ""]
    if not report.origins:
        return [*lines, "Sin peticiones en el periodo.", ""]
    lines += [
        (
            "| Origen | Peticiones | Bloqueadas | Entrada sin caché | Entrada de caché "
            "| Salida | Coste | p50 | p95 | Primer día | Último día |"
        ),
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for origin, stats in report.origins.items():
        lines.append(
            f"| {ORIGIN_LABELS[origin]} | {stats.asks} "
            f"| {stats.blocked} ({_share(stats.blocked, stats.asks)}) "
            f"| {stats.input_tokens} | {stats.cache_read_tokens + stats.cache_write_tokens} "
            f"| {stats.output_tokens} | {_money(stats.cost)} "
            f"| {_seconds(percentile(stats.latencies, 0.5))} "
            f"| {_seconds(percentile(stats.latencies, 0.95))} "
            f"| {stats.first_day} | {stats.last_day} |"
        )
    total = sum(stats.asks for stats in report.origins.values())
    demo = sum(
        report.origins[origin].asks
        for origin in (ORIGIN_DEMO, ORIGIN_UNKNOWN)
        if origin in report.origins
    )
    lines += [
        "",
        (
            f"Tráfico real de la demo: como mucho {demo} de {total} peticiones "
            f"({_share(demo, total)}), las de Render y las sin etiqueta. El resto son "
            "evaluaciones, pruebas de carga y pruebas en local."
        ),
        "",
        (
            "Bloqueadas son las peticiones que paró el filtro de tema (`outcome` `blocked`). "
            "La entrada de caché suma la leída y la escrita. p50 y p95 cuentan solo las "
            "peticiones que llegaron al modelo."
        ),
        "",
        (
            "Cómo se sabe el origen: la API pone a cada traza el `environment` de Langfuse "
            "(`production` en Render, `eval` y `loadtest` según el prefijo del `X-Client-Id` y "
            "`development` en local). Las trazas anteriores llevan `default` y se separan así: "
            "`userId` `eval-…` es evaluación y `loadtest-…`, prueba de carga; una traza que "
            "empieza dentro de la ventana de una corrida real o una sonda de "
            "`loadtest/results/` es prueba de carga; una del mismo proceso de la API "
            "(`service.instance.id`) que atendió una evaluación, que solo corre en local, o "
            "de un proceso con otro Python que el de Render (`service.name` distinto de "
            f"`{RENDER_SERVICE_NAME}`) es desarrollo local. Lo que queda es la demo o una "
            "prueba local con Python 3.12, y sale como «sin etiqueta»: es el máximo de "
            "tráfico real de la demo antes de la etiqueta. El prefijo del `X-Client-Id` lo "
            "pone quien llama: la web manda un UUID, así que nunca sale como evaluación ni "
            "como prueba de carga; quien llame a la API a mano con `eval-…` sí."
        ),
        "",
        "#### Peticiones por día y origen",
        "",
        "| Día | " + " | ".join(DAY_LABELS[o] for o in ORIGINS) + " |",
        "| --- | " + " | ".join("---" for _ in ORIGINS) + " |",
    ]
    for day, counts in report.origin_days.items():
        lines.append(
            f"| {day} | " + " | ".join(str(counts.get(o, 0)) for o in ORIGINS) + " |"
        )
    lines.append("")
    return lines


def _feedback_text(report: Report) -> str:
    feedback = report.feedback
    if feedback.failed:
        code = (
            f"código HTTP {feedback.status}"
            if feedback.status is not None
            else "sin respuesta"
        )
        return f"{UNAVAILABLE} ({code})"
    if not report.total.feedback_total:
        return "la puntuación `user_feedback` no existe en el periodo"
    return _rate(report.total)


def _extract_between(text: str, start_mark: str, end_mark: str) -> str | None:
    """Lo que hay entre dos marcas, si cada una está una vez y en orden."""
    if text.count(start_mark) != 1 or text.count(end_mark) != 1:
        return None
    start = text.index(start_mark)
    end = text.index(end_mark)
    if end < start:
        return None
    return text[start + len(start_mark) : end].strip("\n")


def extract_build_usage(text: str) -> str | None:
    """Lo que hay entre las marcas de construcción, si están una vez y en orden."""
    return _extract_between(text, BUILD_START, BUILD_END)


def extract_ask_cost(text: str) -> str | None:
    """Lo que hay entre las marcas de la medición de coste, si están una vez y en orden."""
    return _extract_between(text, ASK_COST_START, ASK_COST_END)


def _parse_day(value: str) -> date:
    return date.fromisoformat(value)


def main(
    argv: list[str] | None = None,
    environ: MutableMapping[str, str] | None = None,
    client: httpx.Client | None = None,
    now: datetime | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> int:
    environ = os.environ if environ is None else environ
    now = now or datetime.now(UTC)
    parser = argparse.ArgumentParser(
        description="Genera docs/ai-usage.md desde Langfuse."
    )
    parser.add_argument("--since", default=FIRST_DAY, help="primer día, AAAA-MM-DD")
    parser.add_argument(
        "--until", default=None, help="último día, AAAA-MM-DD (por defecto, hoy en UTC)"
    )
    parser.add_argument(
        "--output", default=str(DEFAULT_OUTPUT), help="fichero de salida"
    )
    try:
        args = parser.parse_args(argv)
    except SystemExit as exit_:
        return EXIT_USAGE if exit_.code else EXIT_OK

    try:
        since = _parse_day(args.since)
        until = _parse_day(args.until) if args.until else now.astimezone(UTC).date()
    except ValueError:
        print("Fecha no válida: usa el formato AAAA-MM-DD.", file=sys.stderr)
        return EXIT_USAGE
    if since > until:
        print("--since no puede ser posterior a --until.", file=sys.stderr)
        return EXIT_USAGE

    load_env(ROOT / ".env", environ)
    for name in ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"):
        if not environ.get(name, "").strip():
            print(f"Falta la variable {name} en el entorno y en .env.", file=sys.stderr)
            return EXIT_USAGE

    reader = LangfuseReader(
        environ.get("LANGFUSE_HOST", "").strip() or DEFAULT_LANGFUSE_HOST,
        environ["LANGFUSE_PUBLIC_KEY"].strip(),
        environ["LANGFUSE_SECRET_KEY"].strip(),
        client=client,
        sleep=sleep,
    )
    start = datetime.combine(since, datetime.min.time(), tzinfo=UTC)
    end = datetime.combine(until + timedelta(days=1), datetime.min.time(), tzinfo=UTC)
    try:
        observations = reader.find_observations(start, end)
    except LangfuseError as error:
        print(str(error), file=sys.stderr)
        return EXIT_LANGFUSE
    feedback = reader.find_feedback_scores(start, end)

    windows = load_test_windows(ROOT / "loadtest" / "results")
    report = summarize(observations, feedback, since, until, windows)
    output = Path(args.output)
    previous = None
    previous_cost = None
    if output.exists():
        old = output.read_text(encoding="utf-8")
        previous = extract_build_usage(old)
        previous_cost = extract_ask_cost(old)
    text = render_report(report, previous, now, ask_cost=previous_cost)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(text, encoding="utf-8")
    print(f"Informe escrito en {output}.")
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
