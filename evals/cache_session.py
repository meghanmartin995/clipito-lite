"""Sesión con guion: el mismo documento y cuatro preguntas seguidas, con lo que lee de caché cada una.

Lanza la caja de peticiones en este proceso, con Claude Haiku, el enmascarado y el filtro de
la API (solo reglas: Ollama apunta a un puerto cerrado) y sin Langfuse, sobre el contrato de
10 páginas de `api/ask/tests/fixtures/alquiler-10-paginas.json`. Hace dos recorridos con las
mismas preguntas:

- `page_text`: el texto entero, como lo mandaba la web hasta #129. El documento entero va
  en caché.
- `pages`: las páginas sueltas con la actual, como las manda la web desde #129 (el contrato
  cabe entero en su tope). La API elige páginas: la actual y la primera van en caché y las
  elegidas para cada pregunta, detrás.

Cada recorrido empieza la página 1 con una línea «Copia <id>-<recorrido>», así que su primera
pregunta encuentra el documento sin caché, como la primera pregunta sobre un documento nuevo, y
lee de caché solo el prefijo fijo (herramientas y prompt). Para cada llamada guarda las páginas
que vio el modelo, los tokens de entrada sin caché, leídos y escritos en caché y de salida, el
coste y el coste sin caché del documento: los mismos tokens con solo el prefijo fijo leído de
caché y el resto al precio de entrada, que es la petición de antes de #123 con el mismo texto
(sin valor si la primera llamada del recorrido no leyó el prefijo de caché). Escribe
`evals/results/session-<id>.json` y una tabla.

Uso, desde la raíz y con la clave en el entorno (`set -a; . ./.env; set +a`):

    python evals/cache_session.py --max-spend-usd 0.004

Sale con 2 sin clave. Antes de cada llamada, si lo gastado más la llamada más cara posible
pasa del tope, para, guarda lo hecho con `stopped` en verdadero y sale con 1.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from api.ask.application import AnswerAsk, AskTrace
from api.ask.domain import (
    AskCommand,
    DailyLimits,
    PageText,
    compose_document,
)
from api.ask.infrastructure.anthropic_model import (
    MAX_OUTPUT_TOKENS,
    MODEL,
    PRICES_PER_MTOK,
    HaikuModel,
    build_client,
)
from api.ask.infrastructure.guards import GuardsAdapter
from api.ask.infrastructure.memory_spend import MemorySpend
from api.ask.infrastructure.memory_usage import MemoryUsage

DOCUMENT = ROOT / "api" / "ask" / "tests" / "fixtures" / "alquiler-10-paginas.json"
RESULTS = ROOT / "evals" / "results"
QUESTIONS = (
    "¿Cuánto es la renta?",
    "¿Y cuánto es la fianza?",
    "¿Puedo subarrendar una habitación?",
    "¿Quién paga la comunidad?",
)
CURRENT_PAGE = 1
CLOSED_OLLAMA_URL = "http://localhost:1"
DEFAULT_MAX_SPEND_USD = 0.005
# Coste máximo de una llamada: los 12.000 caracteres del documento a 2 por token (el texto
# del contrato mide unos 2,4), escritos en caché, el prefijo leído y la salida máxima.
# La llamada más cara de la sesión, la primera con el texto entero, ronda 0,0008 $.
WORST_CALL_USD = (
    6_000 * PRICES_PER_MTOK[MODEL][3]
    + 4_000 * PRICES_PER_MTOK[MODEL][2]
    + MAX_OUTPUT_TOKENS * PRICES_PER_MTOK[MODEL][1]
) / 1_000_000


@dataclass(frozen=True)
class Call:
    route: str
    question: str
    outcome: str
    pages_sent: list[int]
    input_tokens: int
    cache_read_input_tokens: int
    cache_creation_input_tokens: int
    output_tokens: int
    cost: float
    cost_without_document_cache: float | None
    answer: str


class RecordingTracer:
    def __init__(self) -> None:
        self.traces: list[AskTrace] = []

    def record(self, trace: AskTrace) -> str | None:
        self.traces.append(trace)
        return None


class NoMetrics:
    def count(self, outcome: str) -> None: ...

    def guard_event(self, guard: str, reason: str) -> None: ...

    def latency(self, seconds: float) -> None: ...

    def tokens_and_cost(self, *args: Any, **kwargs: Any) -> None: ...


class Clock:
    def today(self) -> date:
        return datetime.now(UTC).date()

    def elapsed(self) -> float:
        return time.monotonic()


def load_pages(path: Path = DOCUMENT) -> list[PageText]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return [PageText(page["page"], page["text"]) for page in data["pages"]]


def cost_without_document_cache(
    input_tokens: int,
    cache_read: int,
    cache_write: int,
    output_tokens: int,
    prefix_tokens: int,
    model: str = MODEL,
) -> float:
    """Coste de los mismos tokens si solo el prefijo fijo se leyera de caché y el resto
    fuera entrada sin caché: la petición de antes de #123 con el mismo texto."""
    price_in, price_out, price_read, _ = PRICES_PER_MTOK[model]
    total = input_tokens + cache_read + cache_write
    prefix = min(prefix_tokens, total)
    return (
        prefix * price_read + (total - prefix) * price_in + output_tokens * price_out
    ) / 1_000_000


def marked(pages: list[PageText], mark: str) -> list[PageText]:
    """Las páginas con «Copia <mark>» al principio de la primera: un documento sin caché."""
    if not mark:
        return pages
    first, *rest = pages
    return [PageText(first.number, f"Copia {mark}\n{first.text}"), *rest]


def command(question: str, route: str, pages: list[PageText]) -> AskCommand:
    client_id = "eval-cache-session"
    if route == "pages":
        return AskCommand.create(
            question,
            "",
            len(pages),
            client_id,
            "127.0.0.1",
            pages=pages,
            current_page=CURRENT_PAGE,
        )
    # Como la web hasta #129: todas las páginas en un texto, con la actual marcada.
    text = compose_document(pages, CURRENT_PAGE)
    return AskCommand.create(question, text, len(pages), client_id, "127.0.0.1")


def summarize(
    calls: list[Call], prefix_tokens: dict[str, int | None]
) -> dict[str, Any]:
    by_route: dict[str, Any] = {}
    for route in dict.fromkeys(call.route for call in calls):
        own = [call for call in calls if call.route == route]
        cost = sum(call.cost for call in own)
        known = [call.cost_without_document_cache for call in own]
        before = None if None in known else sum(c for c in known if c is not None)
        by_route[route] = {
            "calls": len(own),
            "prefix_tokens": prefix_tokens.get(route),
            "cost": cost,
            "cost_without_document_cache": before,
            "saving": 1 - cost / before if before else None,
            "follow_up_cache_read": [call.cache_read_input_tokens for call in own[1:]],
        }
    return {"by_route": by_route}


def table(calls: list[Call]) -> str:
    lines = [
        "| Recorrido | Pregunta | Resultado | Páginas | Entrada | Leídos de caché | Escritos en caché | Salida | Coste | Sin caché del documento |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for call in calls:
        pages = ", ".join(map(str, call.pages_sent)) or "todas"
        lines.append(
            f"| `{call.route}` | {call.question} | {call.outcome} | {pages} | "
            f"{call.input_tokens} | "
            f"{call.cache_read_input_tokens} | {call.cache_creation_input_tokens} | "
            f"{call.output_tokens} | {call.cost:.7f} $ | "
            f"{_usd(call.cost_without_document_cache)} |"
        )
    return "\n".join(lines)


class SpendCapReached(Exception):
    """La llamada siguiente podría pasar del tope; lleva lo hecho hasta ahí."""

    def __init__(
        self, calls: list[Call], prefixes: dict[str, int | None], spent: float
    ) -> None:
        super().__init__(f"Parada antes del tope: llevaba {spent:.6f} $")
        self.calls = calls
        self.prefixes = prefixes


def _usd(value: float | None) -> str:
    return "sin medir" if value is None else f"{value:.7f} $"


def run_session(
    model: Any, max_spend: float, pages: list[PageText], mark: str = ""
) -> tuple[list[Call], dict[str, int | None]]:
    tracer = RecordingTracer()
    spend = MemorySpend()
    use_case = AnswerAsk(
        GuardsAdapter(),
        model,
        MemoryUsage(),
        tracer,
        NoMetrics(),
        Clock(),
        limits=DailyLimits(client=100, ip=100, app=100, questions=100),
        spend=spend,
        budget=max_spend,
    )
    calls: list[Call] = []
    prefixes: dict[str, int | None] = {}
    spent = 0.0
    for route in ("page_text", "pages"):
        document = marked(pages, f"{mark}-{route}" if mark else "")
        for question in QUESTIONS:
            if spent + WORST_CALL_USD > max_spend:
                raise SpendCapReached(calls, prefixes, spent)
            answer = use_case.answer(command(question, route, document))
            trace = tracer.traces[-1]
            spent += trace.cost
            if route not in prefixes:
                # La primera llamada del recorrido escribe el documento y lee de caché solo
                # el prefijo fijo. Si no lee nada, la caché del prompt estaba fría.
                read = trace.cache_read_input_tokens
                prefixes[route] = (
                    read if read and trace.cache_creation_input_tokens else None
                )
            prefix = prefixes[route]
            calls.append(
                Call(
                    route=route,
                    question=question,
                    outcome=trace.outcome,
                    pages_sent=list(trace.pages_sent),
                    input_tokens=trace.input_tokens,
                    cache_read_input_tokens=trace.cache_read_input_tokens,
                    cache_creation_input_tokens=trace.cache_creation_input_tokens,
                    output_tokens=trace.output_tokens,
                    cost=trace.cost,
                    cost_without_document_cache=None
                    if prefix is None
                    else cost_without_document_cache(
                        trace.input_tokens,
                        trace.cache_read_input_tokens,
                        trace.cache_creation_input_tokens,
                        trace.output_tokens,
                        prefix,
                    ),
                    answer=json.dumps(answer.tool_calls, ensure_ascii=False),
                )
            )
    return calls, prefixes


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--max-spend-usd", type=float, default=DEFAULT_MAX_SPEND_USD)
    parser.add_argument("--results-dir", type=Path, default=RESULTS)
    args = parser.parse_args(argv)
    client = build_client(os.environ.get("ANTHROPIC_API_KEY"))
    if client is None:
        print("Falta ANTHROPIC_API_KEY en el entorno", file=sys.stderr)
        return 2
    if not 0 < args.max_spend_usd <= 0.01:
        print("--max-spend-usd va de 0 a 0,01", file=sys.stderr)
        return 2
    # Sin Ollama: el filtro de tema decide solo con reglas, como en las corridas de ajuste,
    # aunque el `.env` cargado apunte a un Ollama.
    os.environ["OLLAMA_URL"] = CLOSED_OLLAMA_URL
    run_id = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    stopped = False
    try:
        calls, prefixes = run_session(
            HaikuModel(client), args.max_spend_usd, load_pages(), mark=run_id
        )
    except SpendCapReached as cap:
        print(cap, file=sys.stderr)
        calls, prefixes, stopped = cap.calls, cap.prefixes, True
    result = {
        "id": run_id,
        "model": MODEL,
        "document": str(DOCUMENT.relative_to(ROOT)),
        "current_page": CURRENT_PAGE,
        "stopped": stopped,
        "calls": [call.__dict__ for call in calls],
        "summary": summarize(calls, prefixes),
    }
    args.results_dir.mkdir(parents=True, exist_ok=True)
    path = args.results_dir / f"session-{run_id}.json"
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(table(calls))
    for route, data in result["summary"]["by_route"].items():
        before = data["cost_without_document_cache"]
        saving = "" if before is None else f" ({data['saving']:.0%} menos)"
        print(
            f"{route}: {data['cost']:.6f} $ frente a {_usd(before)} "
            f"sin caché del documento{saving}"
        )
    print(f"Guardado en {path}")
    return 1 if stopped else 0


if __name__ == "__main__":
    raise SystemExit(main())
