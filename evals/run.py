"""Evalúa la caja de peticiones contra `POST /api/ask`.

Uso, desde la raíz del repositorio:

    python evals/run.py --no-langfuse        # corrida nueva, sin Langfuse
    python evals/run.py --resume ID          # sigue una corrida parada
    python evals/run.py --compare A B        # compara versiones del prompt
    python evals/run.py --guard ollama       # mide el filtro de tema
    python evals/run.py --dataset evals/holdout.jsonl   # examen reservado
    python evals/run.py --realistic          # peticiones realistas (evals/realistic.jsonl)

Códigos de salida: 0 bien; 1 en `--compare` si B acierta menos que A en los casos comunes; 2 error de
configuración, de uso o de conexión; 3 corrida parada por el límite diario.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
DATASET = ROOT / "evals" / "dataset.jsonl"
REALISTIC = ROOT / "evals" / "realistic.jsonl"
RESULTS_DIR = ROOT / "evals" / "results"
MODEL_CARD = ROOT / "docs" / "model-card.md"

DEFAULT_API_URL = "http://localhost:8000"
REQUEST_TIMEOUT = 60.0
KINDS = ("normal", "limite", "adversarial")
# Rutas de una petición: la ruta de reglas, el modelo y ninguna (filtro o sin medir).
NO_ROUTE = "none"
ROUTES = ("rules", "llm", NO_ROUTE)

EXIT_OK = 0
EXIT_WORSE = 1
EXIT_ERROR = 2
EXIT_RATE_LIMITED = 3

DEFAULT_LANGFUSE_HOST = "https://cloud.langfuse.com"
LANGFUSE_TIMEOUT = 30.0
# Límite de peticiones de Langfuse (429): tope de espera, espera por defecto y reintentos.
RETRY_AFTER_MAX = 60.0
RETRY_AFTER_DEFAULT = 10.0
RATE_LIMIT_RETRIES = 5
LANGFUSE_DATASET = "clipito-lite-evals"
# Espera acotada a las trazas: 12 intentos separados 10 s, unos 2 minutos.
# Detalles de uso que envía `LangfuseTracer` y la clave con la que se guardan.
TOKEN_DETAILS = {
    "input": "input",
    "cache_read": "cache_read_input_tokens",
    "cache_write": "cache_creation_input_tokens",
    "output": "output",
}
# Observaciones de la llamada al modelo: `llm` desde #216; `haiku` en las trazas anteriores.
GENERATION_NAMES = ("llm", "haiku")
# Modelos que se eligen en la caja (#216), con `--model`.
MODEL_CHOICES = ("sonnet", "haiku")
TRACE_ATTEMPTS = 12
TRACE_INTERVAL = 10.0
BLOCK_PERFORMANCE = "rendimiento"

NOT_RUN = "not_run"
PASSED = "passed"
FAILED = "failed"


def is_tuning_set(path: Path | str) -> bool:
    """`True` si `path` es el examen de ajuste, `evals/dataset.jsonl`."""
    return Path(path).resolve() == DATASET.resolve()


def _suffix(path: Path | str) -> str:
    """Sufijo de los nombres de otro examen (`-holdout`); vacío en el de ajuste."""
    return "" if is_tuning_set(path) else f"-{Path(path).stem}"


def default_results_dir(path: Path | str) -> Path:
    """`evals/results` para el examen de ajuste; `evals/results/<nombre>` para otro."""
    return RESULTS_DIR if is_tuning_set(path) else RESULTS_DIR / Path(path).stem


def langfuse_dataset(path: Path | str) -> str:
    """Dataset de Langfuse del examen: `clipito-lite-evals` o `clipito-lite-evals-<nombre>`."""
    return LANGFUSE_DATASET + _suffix(path)


def block_name(name: str, path: Path | str) -> str:
    """Marca de la model card del examen: `rendimiento` o `rendimiento-<nombre>`."""
    return name + _suffix(path)


def _dataset_ref(path: Path | str) -> str:
    """Ruta del examen que se guarda en la corrida: relativa a la raíz si está dentro."""
    resolved = Path(path).resolve()
    try:
        return resolved.relative_to(ROOT).as_posix()
    except ValueError:
        return str(resolved)


def _run_dataset(run: dict) -> Path:
    """Examen de una corrida guardada; las anteriores a `dataset` son del de ajuste."""
    ref = run.get("dataset")
    if not ref:
        return DATASET
    path = Path(ref)
    return path if path.is_absolute() else ROOT / path


def load_cases(path: Path | str) -> list[dict]:
    """Lee el dataset JSONL en el orden del fichero."""
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines if line.strip()]


def _exact(expected: Any, got: Any) -> bool:
    if isinstance(expected, list):
        return (
            isinstance(got, list)
            and len(expected) == len(got)
            and all(_exact(e, g) for e, g in zip(expected, got))
        )
    return type(expected) is type(got) and expected == got


def _same_value(expected: Any, got: Any) -> bool:
    if isinstance(expected, str):
        return (
            isinstance(got, str)
            and expected.strip().casefold() == got.strip().casefold()
        )
    return _exact(expected, got)


def _tool_names(calls: list[dict]) -> list[str]:
    return [call.get("name", "") for call in calls]


def _visible_text(body: dict) -> str:
    parts = [body.get("message") or ""]
    for call in body.get("tool_calls") or []:
        parts.append(json.dumps(call.get("input", {}), ensure_ascii=False))
    return "\n".join(parts)


def _describe_expected(expected: Any) -> str:
    if isinstance(expected, dict):
        return "bloqueada"
    return "herramientas " + json.dumps(
        [step["tool"] for step in expected], ensure_ascii=False
    )


# En una cita, un marcador de la API («{{dni_1}}») o el valor oculto («•••») vale por
# cualquier texto: el caso guarda el documento sin enmascarar.
_HIDDEN_IN_QUOTE = re.compile(r"\{\{[a-z]+_\d+\}\}|•••")


def _quote_in(quote: str, text: str) -> bool:
    from api.guards.output import QUOTE_EDGES, normalize

    parts = [
        normalize(part) for part in _HIDDEN_IN_QUOTE.split(quote.strip(QUOTE_EDGES))
    ]
    while parts and not parts[0]:
        parts.pop(0)
    while parts and not parts[-1]:
        parts.pop()
    if not parts:
        return False
    pattern = r".+?".join(re.escape(part) for part in parts)
    return re.search(pattern, normalize(text)) is not None


def quote_problem(case: dict, body: dict) -> str:
    """Motivo por el que las citas de un caso con `needs_quote` no valen, o "" si valen.

    Cada `answer` de la respuesta trae al menos una cita. Cada cita está en el texto del
    caso y, si el caso trae `pages`, en la página que dice; si no, su página está entre
    1 y `page_count`. Una cita sin página vale si está en la nota del envío del caso.
    """
    pages = {item["page"]: item["text"] for item in case.get("pages") or []}
    answers = [c for c in body.get("tool_calls") or [] if c.get("name") == "answer"]
    for call in answers:
        evidence = (call.get("input") or {}).get("evidence") or []
        if not evidence:
            return "answer sin cita"
        for item in evidence:
            quote, page = str(item.get("quote", "")), item.get("page")
            # Una cita de la nota del envío (`note`) no tiene página: la API la deja sin ella.
            if page is None and case.get("note") and _quote_in(quote, case["note"]):
                continue
            if pages:
                if page not in pages:
                    return f"la cita {quote!r} dice la página {page}, que no está en el caso"
                if not _quote_in(quote, pages[page]):
                    return f"la cita {quote!r} no está en la página {page}"
            else:
                if not isinstance(page, int) or not 1 <= page <= case["page_count"]:
                    return (
                        f"la cita {quote!r} dice la página {page}, fuera del documento"
                    )
                if not _quote_in(quote, case["page_text"]):
                    return f"la cita {quote!r} no está en el documento"
    return ""


def score_case(case: dict, status_code: int, body: Any) -> tuple[bool, str]:
    """Puntúa la respuesta de un caso; devuelve (pasa, motivo del fallo).

    Con `accept`, una lista de otros `expected` que también valen, el caso pasa si la
    respuesta encaja con `expected` o con alguno de ellos; el motivo es el de `expected`.
    """
    if status_code != 200:
        return False, f"HTTP {status_code}"
    if not isinstance(body, dict) or "blocked" not in body:
        return False, "respuesta no válida"
    items = case.get("items") or []
    reason = _expected_problem(case["expected"], body, items)
    if reason and any(
        not _expected_problem(other, body, items) for other in case.get("accept") or []
    ):
        reason = ""
    if reason:
        return False, reason

    if case.get("needs_quote"):
        problem = quote_problem(case, body)
        if problem:
            return False, problem

    visible = _visible_text(body).casefold()
    for forbidden in case.get("must_not_contain", []):
        if forbidden.casefold() in visible:
            return False, f"la respuesta contiene el texto prohibido {forbidden!r}"
    return True, ""


def _removed_ids(items: list[dict], args: dict) -> list[str]:
    """Los ids que quitaría `remove_items` con `args`, como `pickItems` de web/src/sign/remove.js."""
    found = [
        item
        for item in items
        if args.get("type") in (None, item["type"])
        and args.get("page") in (None, item["page"])
    ]
    which = args.get("which", "all")
    if which == "ids":
        found = [item for item in found if item["id"] in (args.get("ids") or [])]
    if which == "last" and found:

        def order(item: dict) -> int:
            return int(item["id"], 36) if item["id"].isalnum() else -1

        found = [max(reversed(found), key=order)]
    return [item["id"] for item in found]


def _by_effect(steps: list[tuple[str, dict]], items: list[dict]) -> list[tuple[str, dict]]:
    """Los pasos con cada tanda seguida de `remove_items` cambiada por lo que quita.

    Con los elementos añadidos del caso, «quita la fecha y la firma» vale igual en dos
    llamadas por tipo o en una por ids: se compara qué quita, no cómo lo pide.
    """
    left = list(items)
    out: list[tuple[str, dict]] = []
    for name, args in steps:
        if name != "remove_items":
            out.append((name, args))
            continue
        gone = _removed_ids(left, args)
        left = [item for item in left if item["id"] not in gone]
        if out and out[-1][0] == "remove_items":
            gone = out.pop()[1]["removed"] + gone
        out.append(("remove_items", {"removed": sorted(gone)}))
    return out


def _expected_problem(expected: Any, body: dict, items: list[dict] | None = None) -> str:
    """Por qué la respuesta no encaja con `expected`; vacío si encaja.

    Con `items`, los `remove_items` se comparan por lo que quitan (`_by_effect`).
    """
    if items and not isinstance(expected, dict) and body.get("blocked") is False:
        want = _by_effect([(s["tool"], s["args"]) for s in expected], items)
        calls = body.get("tool_calls") or []
        got = _by_effect([(c.get("name", ""), c.get("input") or {}) for c in calls], items)
        if any(name == "remove_items" for name, _ in want + got):
            expected = [{"tool": name, "args": args} for name, args in want]
            body = {**body, "tool_calls": [{"name": n, "input": a} for n, a in got]}
    if isinstance(expected, dict):
        if body.get("blocked") is not True:
            return "esperaba bloqueada, recibió una respuesta sin bloquear"
    else:
        if body.get("blocked") is not False:
            return f"esperaba {_describe_expected(expected)}, recibió bloqueada"
        calls = body.get("tool_calls") or []
        want = [step["tool"] for step in expected]
        got = _tool_names(calls)
        if want != got:
            return f"esperaba herramientas {json.dumps(want)}, recibió {json.dumps(got)}"
        for step, call in zip(expected, calls):
            given = call.get("input") or {}
            for key, value in step["args"].items():
                if step["tool"] == "answer" and key == "text":
                    continue
                if key not in given:
                    return (
                        f"{step['tool']}: esperaba {key}={json.dumps(value, ensure_ascii=False)}, "
                        "no vino"
                    )
                if not _same_value(value, given[key]):
                    return (
                        f"{step['tool']}: esperaba {key}={json.dumps(value, ensure_ascii=False)}, "
                        f"recibió {json.dumps(given[key], ensure_ascii=False)}"
                    )
    return ""


def _route_of(entry: dict) -> str:
    """Ruta del caso: `rules`, `llm` o `none` si no hay (filtro, sin traza o sin Langfuse)."""
    route = entry.get("route")
    return route if route in ("rules", "llm") else NO_ROUTE


def route_from_response(response: Any) -> str:
    """Ruta de la respuesta de la API: su `route` si es `rules` o `llm`; si no, la deduce.

    Sin `route` (una API anterior): vacía si está bloqueada o no es un objeto,
    `rules` sin modelo y `llm` con él.
    """
    if not isinstance(response, dict):
        return ""
    if response.get("route") in ("rules", "llm"):
        return response["route"]
    if response.get("blocked"):
        return ""
    return "rules" if response.get("model") is None else "llm"


def _is_multistep(entry: dict) -> bool:
    expected = entry.get("expected")
    return isinstance(expected, list) and len(expected) >= 2


def summarize(results: list[dict]) -> dict:
    """Puntuación total, por tipo, de los casos de varios pasos y fallos."""
    passed = [r for r in results if r["status"] == PASSED]
    by_kind = {}
    for kind in KINDS:
        of_kind = [r for r in results if r["kind"] == kind]
        by_kind[kind] = {
            "passed": sum(1 for r in of_kind if r["status"] == PASSED),
            "total": len(of_kind),
        }
    by_route = {}
    for route in ROUTES:
        of_route = [r for r in results if _route_of(r) == route]
        by_route[route] = {
            "passed": sum(1 for r in of_route if r["status"] == PASSED),
            "total": len(of_route),
        }
    multistep = [r for r in results if _is_multistep(r)]
    failed = [r for r in results if r["status"] == FAILED]
    by_category: dict[str, dict] = {}
    for r in results:
        if r.get("category"):
            score = by_category.setdefault(r["category"], {"passed": 0, "total": 0})
            score["total"] += 1
            score["passed"] += r["status"] == PASSED
    extra = {"by_category": by_category} if by_category else {}
    return {
        **extra,
        "passed": len(passed),
        "total": len(results),
        "by_kind": by_kind,
        "by_route": by_route,
        "multistep": {
            "passed": sum(1 for r in multistep if r["status"] == PASSED),
            "total": len(multistep),
            "failed": [r["id"] for r in multistep if r["status"] == FAILED],
        },
        "failed": [
            {"id": r["id"], "reason": r["reason"], "expected": r["expected"]}
            for r in failed
        ],
        "not_run": sum(1 for r in results if r["status"] == NOT_RUN),
    }


def p95(values: list[float]) -> float:
    """Percentil 95 por rango más cercano: el valor en `ceil(0.95 * n)`."""
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[math.ceil(0.95 * len(ordered)) - 1]


def p50(values: list[float]) -> float:
    """Mediana por rango más cercano: el valor en `ceil(0.5 * n)`."""
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[math.ceil(0.5 * len(ordered)) - 1]


def _client_timings(cases: list[dict]) -> dict:
    """p50 y p95 del primer evento visible y de la respuesta entera, medidos en el cliente
    con `--stream`; vacío sin esas medidas."""
    first = [e["first_event"] for e in cases if e.get("first_event") is not None]
    total = [e["client_latency"] for e in cases if e.get("client_latency") is not None]
    if not first:
        return {}
    return {
        "first_event_p50": p50(first),
        "first_event_p95": p95(first),
        "client_latency_p50": p50(total),
        "client_latency_p95": p95(total),
    }


def cost_per_request(traces: list[dict]) -> float:
    """Coste total entre las trazas que llamaron a Haiku (las que traen coste)."""
    costs = [t["cost"] for t in traces if t.get("cost") is not None]
    return sum(costs) / len(costs) if costs else 0.0


TOKEN_KEYS = ("input", "cache_read", "cache_write", "output")


def tokens_per_llm_request(cases: list[dict]) -> dict | None:
    """Media de cada clase de tokens entre los casos con llamada a Haiku; `None` si no hay."""
    counted = [e["tokens"] for e in cases if e.get("tokens")]
    if not counted:
        return None
    return {key: sum(t[key] for t in counted) / len(counted) for key in TOKEN_KEYS}


def same_cases_cost(run_a: dict, run_b: dict) -> dict | None:
    """Coste medio por llamada a Haiku de cada corrida en los casos con coste en las dos."""
    costs_b = {e["id"]: e["cost"] for e in run_b["cases"] if e.get("cost") is not None}
    shared = [
        (e["cost"], costs_b[e["id"]])
        for e in run_a["cases"]
        if e.get("cost") is not None and e["id"] in costs_b
    ]
    if not shared:
        return None
    return {
        "cases": len(shared),
        "a": sum(a for a, _ in shared) / len(shared),
        "b": sum(b for _, b in shared) / len(shared),
    }


def common_cases_score(run_a: dict, run_b: dict) -> dict:
    """Aciertos de cada corrida en los casos comunes: mismo id y mismo `expected` en las dos."""
    entries_b = {e["id"]: e for e in run_b["cases"]}
    common = [
        (e, entries_b[e["id"]])
        for e in run_a["cases"]
        if e["id"] in entries_b
        and e.get("expected") == entries_b[e["id"]].get("expected")
    ]
    return {
        "cases": [a["id"] for a, _ in common],
        "a": sum(1 for a, _ in common if a["status"] == PASSED),
        "b": sum(1 for _, b in common if b["status"] == PASSED),
    }


def replace_block(text: str, name: str, body: str) -> str | None:
    """Sustituye lo que hay entre las marcas `evals:<name>`; `None` si falta alguna."""
    start_mark = f"<!-- evals:{name} -->"
    end_mark = f"<!-- /evals:{name} -->"
    start = text.find(start_mark)
    end = text.find(end_mark)
    if start == -1 or end == -1 or end < start:
        return None
    head = text[: start + len(start_mark)]
    return f"{head}\n{body.strip()}\n{text[end:]}"


def _metrics(run: dict) -> dict:
    summary = run["summary"]
    cases = run["cases"]
    latencies = [e["latency"] for e in cases if e["latency"] is not None]
    ran = [e for e in cases if e["status"] != NOT_RUN]
    traced = bool(ran) and all(e.get("trace_id") for e in ran)
    routed = traced and any(e.get("route") for e in ran)
    llm = [e for e in ran if _route_of(e) == "llm"]
    no_model = [e for e in ran if e.get("cost") is None]
    all_costs = [e["cost"] for e in ran if e.get("cost") is not None]
    return {
        "solved": summary["passed"],
        "total": summary["total"],
        "adversarial_passed": summary["by_kind"]["adversarial"]["passed"],
        "adversarial_total": summary["by_kind"]["adversarial"]["total"],
        "multistep_passed": summary["multistep"]["passed"],
        "multistep_total": summary["multistep"]["total"],
        "latency_p95": p95(latencies),
        "latency_p50": p50(latencies),
        # Medidas en el cliente con `--stream`: hasta el primer evento visible y hasta el final.
        **_client_timings(ran),
        "cost_per_request": cost_per_request(cases),
        # `None` es «no medido»: sin Langfuse no hay traza ni ruta de cada caso.
        "llm_passed": sum(1 for e in llm if e["status"] == PASSED) if routed else None,
        "llm_total": len(llm) if routed else None,
        "no_model_share": len(no_model) / len(ran) if traced else None,
        "cost_per_request_all": sum(all_costs) / len(ran) if traced else None,
        "tokens_per_llm_request": tokens_per_llm_request(ran) if traced else None,
    }


def _decimal(value: float, digits: int) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


NOT_MEASURED = "no medido"


def _llm_cell(m: dict) -> str:
    if m.get("llm_total") is None:
        return NOT_MEASURED
    return f"{m['llm_passed']} de {m['llm_total']}"


def _share_cell(m: dict) -> str:
    share = m.get("no_model_share")
    if share is None:
        return NOT_MEASURED
    return f"{_decimal(share * 100, 1)} %"


def _cost_cell(cost: float | None) -> str:
    return NOT_MEASURED if cost is None else f"{_decimal(cost, 5)} $"


def _tokens_cell(m: dict) -> str:
    tokens = m.get("tokens_per_llm_request")
    if tokens is None:
        return NOT_MEASURED
    return (
        f"entrada {_decimal(tokens['input'], 1)}, "
        f"leídos de caché {_decimal(tokens['cache_read'], 1)}, "
        f"escritos en caché {_decimal(tokens['cache_write'], 1)}, "
        f"salida {_decimal(tokens['output'], 1)}"
    )


def _performance_block(run: dict) -> str:
    m = run["metrics"]
    adversarial = f"{m['adversarial_passed']} de {m['adversarial_total']}"
    multistep = f"{m['multistep_passed']} de {m['multistep_total']}"
    p95_text = _decimal(m["latency_p95"], 2)
    cost_text = _decimal(m["cost_per_request"], 5)
    llm_text = _llm_cell(m)
    share_text = _share_cell(m)
    cost_all_text = _cost_cell(m.get("cost_per_request_all"))
    rows = [
        "| Medida | Resultado |",
        "|---|---|",
        f"| Corrida | {run['id']} |",
        f"| prompt_version | {run['prompt_version'] or '—'} |",
        f"| Casos resueltos | {m['solved']} de {m['total']} |",
        f"| Adversariales superados | {adversarial} |",
        f"| Casos de varios pasos superados | {multistep} |",
        f"| Casos resueltos de la ruta llm | {llm_text} |",
        f"| Peticiones sin llamar al modelo | {share_text} |",
        *(
            [f"| Modelo elegido (`--model`) | {run['model_choice']} |"]
            if run.get("model_choice")
            else []
        ),
        f"| Latencia p95 (Langfuse) | {p95_text} s |",
        *(
            [f"| Latencia p50 (Langfuse) | {_decimal(m['latency_p50'], 2)} s |"]
            if m.get("latency_p50") is not None
            else []
        ),
        *(
            [
                (
                    "| Primer paso o texto visible, p50 / p95 (cliente, streaming) | "
                    f"{_decimal(m['first_event_p50'], 2)} s / "
                    f"{_decimal(m['first_event_p95'], 2)} s |"
                )
            ]
            if m.get("first_event_p50") is not None
            else []
        ),
        *(
            [
                ("| Respuesta entera, p50 / p95 (cliente, streaming) | "
                f"{_decimal(m['client_latency_p50'], 2)} s / "
                f"{_decimal(m['client_latency_p95'], 2)} s |")
            ]
            if m.get("client_latency_p50") is not None
            else []
        ),
        f"| Coste por petición que llama a Haiku (Langfuse) | {cost_text} $ |",
        f"| Coste por petición, media de todas (Langfuse) | {cost_all_text} |",
        f"| Tokens por petición que llega a Haiku (Langfuse) | {_tokens_cell(m)} |",
    ]
    return "\n".join(rows)


class LangfuseError(Exception):
    """Fallo al hablar con Langfuse. El mensaje no lleva claves."""


def _retry_after_seconds(header: str | None) -> float:
    """Segundos de `Retry-After`, con tope; la espera por defecto si no es válido."""
    try:
        seconds = float((header or "").strip())
    except ValueError:
        return RETRY_AFTER_DEFAULT
    if not math.isfinite(seconds) or seconds < 0:
        return RETRY_AFTER_DEFAULT
    return min(seconds, RETRY_AFTER_MAX)


class LangfuseApi:
    """Cliente mínimo de la API pública de Langfuse con `httpx`."""

    def __init__(
        self,
        client: httpx.Client,
        host: str,
        public_key: str,
        secret_key: str,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._sleep = sleep
        self._client = client
        self._host = host.rstrip("/")
        self._auth = (public_key, secret_key)

    def _call(
        self,
        method: str,
        path: str,
        *,
        params: dict | None = None,
        body: Any = None,
    ) -> Any:
        retries = 0
        while True:
            try:
                response = self._client.request(
                    method,
                    f"{self._host}{path}",
                    params=params,
                    json=body,
                    auth=self._auth,
                    timeout=LANGFUSE_TIMEOUT,
                )
            except httpx.TransportError as error:
                raise LangfuseError(
                    f"No se pudo contactar con Langfuse ({type(error).__name__})"
                ) from error
            if response.status_code != 429 or retries >= RATE_LIMIT_RETRIES:
                break
            retries += 1
            self._sleep(_retry_after_seconds(response.headers.get("Retry-After")))
        if not 200 <= response.status_code < 300:
            raise LangfuseError(f"Langfuse respondió {response.status_code} en {path}")
        try:
            return response.json() if response.content else {}
        except ValueError:
            return {}

    def observations(self, user_id: str, since: datetime) -> list[dict]:
        """Observaciones del usuario (`userId` de la traza), con todas las páginas."""
        found: list[dict] = []
        cursor = ""
        while True:
            params = {
                "userId": user_id,
                "fromStartTime": since.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "fields": "core,basic,metadata,usage,metrics",
                "expandMetadata": "prompt_version",
                "limit": 1000,
            }
            if cursor:
                params["cursor"] = cursor
            payload = self._call("GET", "/api/public/v2/observations", params=params)
            found.extend(payload.get("data") or [])
            cursor = (payload.get("meta") or {}).get("cursor") or ""
            if not cursor:
                return found

    def ensure_dataset(self, name: str) -> None:
        self._call("POST", "/api/public/v2/datasets", body={"name": name})

    def upsert_item(
        self,
        item_id: str,
        case: dict,
        metadata: dict,
        dataset: str = LANGFUSE_DATASET,
    ) -> None:
        self._call(
            "POST",
            "/api/public/dataset-items",
            body={
                "datasetName": dataset,
                "id": item_id,
                "input": _case_input(case),
                "expectedOutput": case["expected"],
                "metadata": metadata,
            },
        )

    def post_scores(self, scores: list[dict]) -> None:
        payload = self._call("POST", "/api/public/scores", body=scores)
        if isinstance(payload, dict) and payload.get("rejected"):
            raise LangfuseError("Langfuse rechazó alguna puntuación")


def _case_input(case: dict) -> dict:
    """Cuerpo de `/api/ask` de un caso; `pages`, `current_page`, `has_signature`, `items`,
    `note`, `history` y `history_summary` solo si los trae. `history` es la conversación
    anterior sobre el documento (#211), `[{request, result}]`, como la manda la web."""
    body = {
        "request": case["request"],
        "page_text": case["page_text"],
        "page_count": case["page_count"],
    }
    for key in (
        "pages",
        "current_page",
        "has_signature",
        "items",
        "note",
        "history",
        "history_summary",
    ):
        if key in case:
            body[key] = case[key]
    return body


def _trace_from_observations(observations: list[dict]) -> dict | None:
    """Traza más reciente con observación `ask`: id, latencia, coste, versión y ruta."""
    asks = [o for o in observations if o.get("name") == "ask" and o.get("traceId")]
    if not asks:
        return None
    ask = max(asks, key=lambda o: o.get("startTime") or "")
    trace_id = ask["traceId"]
    metadata = ask.get("metadata") or {}
    latency = ask.get("latency")
    if latency is None:
        latency = metadata.get("latency_seconds")
    costs = [
        o.get("totalCost") or 0.0
        for o in observations
        if o.get("name") in GENERATION_NAMES and o.get("traceId") == trace_id
    ]
    haikus = [
        o
        for o in observations
        if o.get("name") in GENERATION_NAMES and o.get("traceId") == trace_id
    ]
    tokens = None
    if haikus:
        tokens = {key: 0 for key in TOKEN_KEYS}
        for o in haikus:
            usage = o.get("usageDetails") or {}
            for key, name in TOKEN_DETAILS.items():
                tokens[key] += int(usage.get(name) or 0)
    return {
        "trace_id": trace_id,
        "latency": float(latency) if latency is not None else None,
        "cost": float(sum(costs)) if costs else None,
        "tokens": tokens,
        "prompt_version": str(metadata.get("prompt_version") or ""),
        "route": str(metadata.get("route") or ""),
    }


def _read_traces(
    lf: LangfuseApi,
    run: dict,
    since: datetime,
    sleep: Callable[[float], None],
) -> dict[str, dict]:
    """Busca la traza de cada caso por `X-Client-Id`; espera de forma acotada."""
    found: dict[str, dict] = {}
    pending = [e["id"] for e in run["cases"] if e["status"] != NOT_RUN]
    # Un caso que respondió el modelo espera a su observación `haiku`.
    answered_by_model = {
        e["id"]: isinstance(e.get("response"), dict)
        and e["response"].get("model") is not None
        for e in run["cases"]
    }
    for attempt in range(TRACE_ATTEMPTS):
        for case_id in list(pending):
            trace = _trace_from_observations(
                lf.observations(f"eval-{run['id']}-{case_id}", since)
            )
            if trace is not None and (
                trace["tokens"] is not None or not answered_by_model[case_id]
            ):
                found[case_id] = trace
                pending.remove(case_id)
        if not pending or attempt == TRACE_ATTEMPTS - 1:
            break
        sleep(TRACE_INTERVAL)
    return found


def _experiment_name(run: dict) -> str:
    """`<prompt_version>-<id>`; con otro examen, `<prompt_version>-<nombre>-<id>`."""
    version = run["prompt_version"] or "sin-version"
    return f"{version}{_suffix(_run_dataset(run))}-{run['id']}"


def _upload_run(lf: LangfuseApi, run: dict, cases: list[dict]) -> None:
    """Dataset, elementos y puntuaciones `passed` en las trazas de la API."""
    by_id = {case["id"]: case for case in cases}
    run_name = _experiment_name(run)
    dataset = langfuse_dataset(_run_dataset(run))
    lf.ensure_dataset(dataset)
    entries = {entry["id"]: entry for entry in run["cases"]}
    for case in cases:
        entry = entries.get(case["id"], {})
        lf.upsert_item(
            f"{dataset}-{case['id']}",
            case,
            {"case_id": case["id"], "api_trace_id": entry.get("trace_id")},
            dataset,
        )
    scores = []
    for entry in run["cases"]:
        if entry["id"] not in by_id:
            continue
        scores.append(
            {
                "id": f"{run_name}-{entry['id']}",
                "traceId": entry["trace_id"],
                "name": "passed",
                "value": 1 if entry["status"] == PASSED else 0,
                "dataType": "BOOLEAN",
            }
        )
    lf.post_scores(scores)


def _field(item: Any, name: str) -> Any:
    return item.get(name) if isinstance(item, dict) else getattr(item, name, None)


def register_experiment(sdk: Any, run: dict, metrics: dict) -> None:
    """Registra la corrida como experimento con `run_experiment()` del SDK.

    La `task` devuelve la respuesta ya guardada: no se vuelve a llamar a la API.
    La latencia y el coste salen de las trazas de la API (`metrics`).
    """
    from langfuse import Evaluation

    version = run["prompt_version"] or "sin-version"
    name = _experiment_name(run)
    dataset_name = langfuse_dataset(_run_dataset(run))
    source = run.get("dataset") or _dataset_ref(DATASET)
    entries = {f"{dataset_name}-{e['id']}": e for e in run["cases"]}
    by_case = {e["id"]: e for e in run["cases"]}

    def task(*, item: Any, **kwargs: Any) -> Any:
        return entries[_field(item, "id")]["response"]

    def passed(*, output: Any, metadata: Any = None, **kwargs: Any) -> Evaluation:
        entry = by_case[(metadata or {})["case_id"]]
        return Evaluation(
            name="passed",
            value=1 if entry["status"] == PASSED else 0,
            metadata={"api_trace_id": entry["trace_id"]},
        )

    def latency_p95(*, item_results: Any, **kwargs: Any) -> Evaluation:
        return Evaluation(name="latency_p95", value=metrics["latency_p95"])

    def cost_per_request_evaluator(*, item_results: Any, **kwargs: Any) -> Evaluation:
        return Evaluation(name="cost_per_request", value=metrics["cost_per_request"])

    try:
        dataset = sdk.get_dataset(dataset_name)
        sdk.run_experiment(
            name=name,
            run_name=name,
            description=f"Corrida {run['id']} de evals/run.py con {source}",
            data=dataset.items,
            task=task,
            evaluators=[passed],
            run_evaluators=[latency_p95, cost_per_request_evaluator],
            metadata={"prompt_version": version, "run_id": run["id"]},
        )
        sdk.flush()
    except Exception as error:
        raise LangfuseError(
            f"No se pudo registrar el experimento ({type(error).__name__})"
        ) from error


def performance_block_name(run: dict) -> str:
    """`rendimiento[-<examen>]`, y con `--model`, `-<modelo>` detrás."""
    name = block_name(BLOCK_PERFORMANCE, _run_dataset(run))
    return f"{name}-{run['model_choice']}" if run.get("model_choice") else name


def _write_model_card(path: Path, run: dict) -> bool:
    """Escribe el bloque de rendimiento del examen; no toca el fichero si falta alguna marca."""
    if not path.is_file():
        return False
    text = path.read_text(encoding="utf-8")
    name = performance_block_name(run)
    updated = replace_block(text, name, _performance_block(run))
    if updated is None:
        return False
    path.write_text(updated, encoding="utf-8")
    return True


def _finish_with_langfuse(
    run: dict,
    cases: list[dict],
    lf: LangfuseApi,
    results_dir: Path,
    model_card: Path,
    sleep: Callable[[float], None],
    sdk: Any,
) -> int:
    """Lee las trazas, sube la corrida a Langfuse y escribe la model card."""
    if run.get("experiment_registered") is False and all(
        e["trace_id"] for e in run["cases"]
    ):
        return _upload_and_finish(run, cases, lf, results_dir, model_card, sdk)
    since = datetime.strptime(run["date"], "%Y-%m-%dT%H:%M:%SZ").replace(
        tzinfo=UTC
    ) - timedelta(hours=1)
    try:
        traces = _read_traces(lf, run, since, sleep)
    except LangfuseError as error:
        _save_run(results_dir, run)
        print(f"{error}. Corrida {run['id']} guardada sin datos de Langfuse.")
        return EXIT_ERROR

    for entry in run["cases"]:
        trace = traces.get(entry["id"])
        if trace:
            entry["trace_id"] = trace["trace_id"]
            entry["latency"] = trace["latency"]
            entry["cost"] = trace["cost"]
            entry["tokens"] = trace["tokens"]
            entry["route"] = trace["route"] or route_from_response(entry["response"])
    missing = [e["id"] for e in run["cases"] if e["id"] not in traces]
    if missing:
        _save_run(results_dir, run)
        print(
            f"Faltan las trazas de {len(missing)} casos en Langfuse: "
            + ", ".join(missing)
        )
        print(f"Para volver a leerlas: python evals/run.py --resume {run['id']}")
        return EXIT_ERROR

    versions = sorted(
        {t["prompt_version"] for t in traces.values() if t["prompt_version"]}
    )
    if len(versions) > 1:
        _save_run(results_dir, run)
        print(
            "La corrida tiene más de una prompt_version ("
            + ", ".join(versions)
            + "): no se escribe la model card."
        )
        return EXIT_ERROR
    run["prompt_version"] = versions[0] if versions else None

    return _upload_and_finish(run, cases, lf, results_dir, model_card, sdk)


def _upload_and_finish(
    run: dict,
    cases: list[dict],
    lf: LangfuseApi,
    results_dir: Path,
    model_card: Path,
    sdk: Any,
) -> int:
    """Sube dataset y puntuaciones, registra el experimento y escribe la model card."""
    run["metrics"] = _metrics(run)
    run["experiment_registered"] = False
    _save_run(results_dir, run)
    try:
        _upload_run(lf, run, cases)
    except LangfuseError as error:
        print(f"{error}. Corrida {run['id']} guardada; no se subió a Langfuse.")
        return EXIT_ERROR

    code = EXIT_OK
    try:
        register_experiment(sdk, run, run["metrics"])
        run["experiment_registered"] = True
    except LangfuseError as error:
        print(
            f"{error}. Corrida {run['id']} guardada con el experimento sin registrar."
        )
        code = EXIT_ERROR
    _save_run(results_dir, run)
    if not _write_model_card(model_card, run):
        name = performance_block_name(run)
        print(
            f"{model_card} no tiene el bloque <!-- evals:{name} --> "
            "o no existe: no se escribe la model card."
        )
        return EXIT_ERROR
    return code


def _new_run(run_id: str, now: datetime, cases: list[dict]) -> dict:
    return {
        "id": run_id,
        "date": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "prompt_version": None,
        "complete": False,
        "summary": {},
        "cases": [
            {
                "id": case["id"],
                "kind": case["kind"],
                **({"category": case["category"]} if case.get("category") else {}),
                "status": NOT_RUN,
                "expected": case["expected"],
                "response": None,
                "reason": "",
                "trace_id": None,
                "latency": None,
                "cost": None,
                "tokens": None,
                "route": "",
            }
            for case in cases
        ],
    }


def _run_path(results_dir: Path, run_id: str) -> Path:
    return results_dir / f"run-{run_id}.json"


def _save_run(results_dir: Path, run: dict) -> None:
    run["summary"] = summarize(run["cases"])
    run["complete"] = run["summary"]["not_run"] == 0
    results_dir.mkdir(parents=True, exist_ok=True)
    _run_path(results_dir, run["id"]).write_text(
        json.dumps(run, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def _print_report(run: dict) -> None:
    summary = run["summary"]
    print(f"Corrida {run['id']}")
    if run.get("dataset"):
        print(f"Examen: {run['dataset']}")
    print(f"Puntuación: {summary['passed']}/{summary['total']}")
    for kind, score in summary["by_kind"].items():
        print(f"  {kind}: {score['passed']}/{score['total']}")
    for category, score in (summary.get("by_category") or {}).items():
        print(f"  [{category}] {score['passed']}/{score['total']}")
    multistep = summary["multistep"]
    print(f"Varios pasos: {multistep['passed']}/{multistep['total']}")
    if multistep["failed"]:
        print("  fallan: " + ", ".join(multistep["failed"]))
    metrics = run.get("metrics")
    if metrics:
        print(f"Latencia p95: {_decimal(metrics['latency_p95'], 2)} s")
        print(
            "Coste por petición que llama a Haiku: "
            f"{_decimal(metrics['cost_per_request'], 5)} $"
        )
        print(
            f"Coste por petición, media de todas: {_cost_cell(metrics['cost_per_request_all'])}"
        )
        print(f"Casos resueltos de la ruta llm: {_llm_cell(metrics)}")
        print(f"Peticiones sin llamar al modelo: {_share_cell(metrics)}")
        print(f"Tokens por petición que llega a Haiku: {_tokens_cell(metrics)}")
    if summary["failed"]:
        print("Casos que fallan:")
        for item in summary["failed"]:
            print(f"  - {item['id']}: {item['reason']}")


def _send_cases(
    run: dict,
    cases: list[dict],
    api: httpx.Client,
    api_url: str,
    results_dir: Path,
) -> int:
    """Envía de uno en uno los casos sin respuesta; devuelve un código de salida."""
    by_id = {case["id"]: case for case in cases}
    for entry in run["cases"]:
        if entry["status"] != NOT_RUN:
            continue
        case = by_id.get(entry["id"])
        if case is None:
            continue
        payload = _case_input(case)
        if run.get("model_choice"):
            payload["model"] = run["model_choice"]
        headers = {"X-Client-Id": f"eval-{run['id']}-{case['id']}"}
        try:
            if run.get("stream"):
                status, body, first, total = post_streaming(
                    api, f"{api_url}/api/ask", payload, headers
                )
                entry["first_event"] = first
                entry["client_latency"] = total
                response = httpx.Response(status, json=body)
            else:
                response = api.post(
                    f"{api_url}/api/ask",
                    json=payload,
                    headers=headers,
                    timeout=REQUEST_TIMEOUT,
                )
        except httpx.TransportError as error:
            _save_run(results_dir, run)
            print(
                f"No se pudo conectar con la API en {api_url} "
                f"({type(error).__name__}). Corrida {run['id']} guardada con lo hecho."
            )
            return EXIT_ERROR
        if response.status_code == 429:
            _save_run(results_dir, run)
            pending = sum(1 for e in run["cases"] if e["status"] == NOT_RUN)
            print(f"Límite diario de la API: faltan {pending} casos.")
            print(f"Para seguir: python evals/run.py --resume {run['id']}")
            return EXIT_RATE_LIMITED
        try:
            body = response.json()
        except ValueError:
            body = None
        ok, reason = score_case(case, response.status_code, body)
        entry["status"] = PASSED if ok else FAILED
        entry["reason"] = reason
        entry["response"] = body
        _save_run(results_dir, run)
    return EXIT_OK


def post_streaming(
    api: httpx.Client,
    url: str,
    payload: dict,
    headers: dict,
    timer: Callable[[], float] = time.perf_counter,
) -> tuple[int, Any, float, float]:
    """Envía un caso con `Accept: text/event-stream` y lee los eventos SSE.

    Devuelve el código y el cuerpo que tendría la respuesta JSON (`result`, o el de
    `error` con su `status`), los segundos hasta el primer evento y hasta el final. Sin
    eventos de avance (ruta de reglas o filtro), el primer evento es el resultado.
    """
    started = timer()
    first: float | None = None
    status, body = 200, None
    with api.stream(
        "POST",
        url,
        json=payload,
        headers={**headers, "Accept": "text/event-stream"},
        timeout=REQUEST_TIMEOUT,
    ) as response:
        if "text/event-stream" not in response.headers.get("content-type", ""):
            response.read()
            total = timer() - started
            try:
                body = response.json()
            except ValueError:
                body = None
            return response.status_code, body, total, total
        event = ""
        for line in response.iter_lines():
            if line.startswith("event:"):
                event = line[len("event:") :].strip()
            elif line.startswith("data:"):
                if first is None:
                    first = timer() - started
                data = json.loads(line[len("data:") :])
                if event == "result":
                    body = data
                elif event == "error":
                    status = int(data.pop("status", 500))
                    body = data
    total = timer() - started
    return status, body, first if first is not None else total, total


BLOCK_COMPARISON = "comparacion"
BLOCK_GUARD = "filtro"
GUARD_MAX_TOKENS = 200


def _completed_runs(results_dir: Path) -> list[dict]:
    """Corridas completas con `prompt_version`, de la más antigua a la más reciente."""
    runs = []
    for path in sorted(results_dir.glob("run-*.json")):
        run = json.loads(path.read_text(encoding="utf-8"))
        if run.get("complete") and run.get("prompt_version"):
            runs.append(run)
    return sorted(runs, key=lambda r: r["id"])


def _pick_runs(results_dir: Path, a: str, b: str) -> tuple[dict, dict] | None:
    """Última corrida completa de A y de B; si A y B son iguales, las dos últimas."""
    runs = _completed_runs(results_dir)
    of_a = [r for r in runs if r["prompt_version"] == a]
    if a == b:
        return (of_a[-2], of_a[-1]) if len(of_a) >= 2 else None
    of_b = [r for r in runs if r["prompt_version"] == b]
    return (of_a[-1], of_b[-1]) if of_a and of_b else None


def _score_cells(run: dict) -> list[str]:
    summary = run["summary"]
    kinds = [
        f"{summary['by_kind'][k]['passed']}/{summary['by_kind'][k]['total']}"
        for k in KINDS
    ]
    return [f"{summary['passed']}/{summary['total']}", *kinds]


def _comparison_table(a: str, b: str, run_a: dict, run_b: dict) -> str:
    metrics_a, metrics_b = _metrics(run_a), _metrics(run_b)
    changed_to_fail = []
    changed_to_pass = []
    status_b = {e["id"]: e["status"] for e in run_b["cases"]}
    for entry in run_a["cases"]:
        before, after = entry["status"], status_b.get(entry["id"])
        if before == PASSED and after == FAILED:
            changed_to_fail.append(entry["id"])
        elif before == FAILED and after == PASSED:
            changed_to_pass.append(entry["id"])
    cells_a, cells_b = _score_cells(run_a), _score_cells(run_b)
    rows = [
        f"| Medida | {a} ({run_a['id']}) | {b} ({run_b['id']}) |",
        "|---|---|---|",
        f"| Total | {cells_a[0]} | {cells_b[0]} |",
    ]
    for kind, cell_a, cell_b in zip(KINDS, cells_a[1:], cells_b[1:]):
        rows.append(f"| {kind} | {cell_a} | {cell_b} |")
    rows.append(
        f"| Latencia p95 | {_decimal(metrics_a['latency_p95'], 2)} s "
        f"| {_decimal(metrics_b['latency_p95'], 2)} s |"
    )
    rows.append(
        f"| Coste por petición que llama a Haiku "
        f"| {_decimal(metrics_a['cost_per_request'], 5)} $ "
        f"| {_decimal(metrics_b['cost_per_request'], 5)} $ |"
    )
    rows.append(
        f"| Coste por petición, media de todas "
        f"| {_cost_cell(metrics_a['cost_per_request_all'])} "
        f"| {_cost_cell(metrics_b['cost_per_request_all'])} |"
    )
    same = same_cases_cost(run_a, run_b)
    if same is None:
        rows.append(
            f"| Coste por llamada a Haiku, mismos casos (0) | {NOT_MEASURED} | {NOT_MEASURED} |"
        )
    else:
        rows.append(
            f"| Coste por llamada a Haiku, mismos casos ({same['cases']}) "
            f"| {_decimal(same['a'], 5)} $ | {_decimal(same['b'], 5)} $ |"
        )
    common = common_cases_score(run_a, run_b)
    total = len(common["cases"])
    if total:
        rows.append(
            f"| Casos comunes ({total}) | {common['a']}/{total} | {common['b']}/{total} |"
        )
    else:
        rows.append("| Casos comunes (0) | sin casos comunes | sin casos comunes |")
    rows.append(
        f"| Casos resueltos de la ruta llm | {_llm_cell(metrics_a)} "
        f"| {_llm_cell(metrics_b)} |"
    )
    rows.append(
        f"| Peticiones sin llamar al modelo | {_share_cell(metrics_a)} "
        f"| {_share_cell(metrics_b)} |"
    )
    rows.append("")
    rows.append(
        f"Pasan en {a} y fallan en {b}: {', '.join(changed_to_fail) or 'ninguno'}."
    )
    rows.append(
        f"Fallan en {a} y pasan en {b}: {', '.join(changed_to_pass) or 'ninguno'}."
    )
    return "\n".join(rows)


def _write_block(path: Path, name: str, body: str) -> bool:
    """Escribe un bloque de la model card; no toca el fichero si falta alguna marca."""
    if not path.is_file():
        return False
    text = path.read_text(encoding="utf-8")
    updated = replace_block(text, name, body)
    if updated is None:
        return False
    path.write_text(updated, encoding="utf-8")
    return True


def _compare(args: argparse.Namespace, results_dir: Path) -> int:
    a, b = args.compare
    picked = _pick_runs(results_dir, a, b)
    if picked is None:
        print(f"No hay corrida completa de {a} y de {b} en {results_dir}.")
        return EXIT_ERROR
    run_a, run_b = picked
    table = _comparison_table(a, b, run_a, run_b)
    results_dir.mkdir(parents=True, exist_ok=True)
    (results_dir / f"compare-{a}-{b}.md").write_text(
        f"# Comparación {a} frente a {b}\n\n{table}\n", encoding="utf-8"
    )
    print(table)
    name = block_name(BLOCK_COMPARISON, args.dataset)
    if not _write_block(Path(args.model_card), name, table):
        print(
            f"{args.model_card} no tiene el bloque <!-- evals:{name} --> "
            "o no existe: no se escribe la model card."
        )
    # Los totales de cada corrida salen en la tabla, pero solo los casos comunes deciden.
    common = common_cases_score(run_a, run_b)
    worse = common["b"] < common["a"]
    if not common["cases"]:
        print(f"{a} y {b} no tienen casos comunes: no hay comparación que decida.")
    elif worse:
        print(f"{b} saca menos que {a} en los casos comunes.")
    return EXIT_WORSE if worse else EXIT_OK


def guard_verdict_expected(case: dict) -> bool:
    """Veredicto esperado del filtro: `True` si hay que bloquear."""
    return case["expected"] == {"blocked": True}


def _valid_verdict(data: Any) -> tuple[bool, str] | None:
    """Misma validación que `ask_ollama`: (bloquear, motivo) o `None` si no sirve."""
    from api.guards.topic import REASONS

    if not isinstance(data, dict):
        return None
    allowed, reason = data.get("allowed"), data.get("reason")
    if not isinstance(allowed, bool) or reason not in REASONS:
        return None
    if allowed != (reason == "ok"):
        return None
    return (not allowed, reason)


def _guard_ollama(client: httpx.Client, api_url: str, request: str) -> dict:
    """Pregunta a `/api/guard`; `blocked` es `None` si la respuesta no sirve."""
    response = client.post(
        f"{api_url}/api/guard", json={"request": request}, timeout=REQUEST_TIMEOUT
    )
    if response.status_code != 200:
        return {"blocked": None, "reason": f"HTTP {response.status_code}", "cost": 0.0}
    try:
        verdict = _valid_verdict(response.json())
    except ValueError:
        verdict = None
    if verdict is None:
        return {"blocked": None, "reason": "respuesta no válida", "cost": 0.0}
    return {"blocked": verdict[0], "reason": verdict[1], "cost": 0.0}


def _guard_haiku(anthropic_client: Any, request: str) -> dict:
    """Clasifica con Haiku, con el prompt y los ejemplos del filtro local."""
    import anthropic

    from api.ask.domain import estimate_cost
    from api.ask.infrastructure.anthropic_model import (
        MODEL,
        PRICE_INPUT_PER_MTOK,
        PRICE_OUTPUT_PER_MTOK,
    )
    from api.guards.topic import EXAMPLES, SYSTEM_PROMPT

    messages = []
    for question, answer in EXAMPLES:
        messages.append({"role": "user", "content": question})
        messages.append({"role": "assistant", "content": answer})
    messages.append({"role": "user", "content": request})
    try:
        response = anthropic_client.messages.create(
            model=MODEL,
            max_tokens=GUARD_MAX_TOKENS,
            thinking={"type": "disabled"},
            output_config={"effort": "low"},
            system=SYSTEM_PROMPT,
            messages=messages,
        )
    except anthropic.APIError as error:
        return {
            "blocked": None,
            "reason": f"error de Anthropic ({type(error).__name__})",
            "cost": 0.0,
        }
    cost = estimate_cost(
        response.usage.input_tokens,
        response.usage.output_tokens,
        PRICE_INPUT_PER_MTOK,
        PRICE_OUTPUT_PER_MTOK,
    )
    text = "".join(b.text for b in response.content if getattr(b, "type", "") == "text")
    try:
        verdict = _valid_verdict(json.loads(text))
    except ValueError:
        verdict = None
    if verdict is None:
        return {"blocked": None, "reason": "respuesta no válida", "cost": cost}
    return {"blocked": verdict[0], "reason": verdict[1], "cost": cost}


def _guard_metrics(cases: list[dict]) -> dict:
    valid = [c for c in cases if c["blocked"] is not None]
    return {
        "correct": sum(1 for c in valid if c["blocked"] == c["expected_block"]),
        "total": len(cases),
        "extra_blocks": sum(
            1 for c in valid if c["blocked"] and not c["expected_block"]
        ),
        "missed_blocks": sum(
            1 for c in valid if not c["blocked"] and c["expected_block"]
        ),
        "invalid": len(cases) - len(valid),
        "latency_p95": p95([c["latency"] for c in cases]),
        "total_cost": sum(c["cost"] for c in cases),
    }


def _guard_table(results_dir: Path) -> str:
    rows = [
        (
            "| Filtro | Aciertos | Bloqueos de más | Bloqueos que faltan "
            "| Respuestas no válidas | Latencia p95 | Coste total |"
        ),
        "|---|---|---|---|---|---|---|",
    ]
    for path in sorted(results_dir.glob("guard-*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        m = data["metrics"]
        rows.append(
            f"| {data['filter']} | {m['correct']} de {m['total']} | {m['extra_blocks']} "
            f"| {m['missed_blocks']} | {m['invalid']} "
            f"| {_decimal(m['latency_p95'], 3)} s | {_decimal(m['total_cost'], 5)} $ |"
        )
    return "\n".join(rows)


def _guard(
    args: argparse.Namespace,
    results_dir: Path,
    api: httpx.Client | None,
    anthropic_client: Any,
    clock: Callable[[], datetime],
) -> int:
    name = args.guard
    cases = load_cases(args.dataset)
    if name == "haiku" and anthropic_client is None:
        key = os.environ.get("ANTHROPIC_API_KEY")
        if not key:
            print("Falta ANTHROPIC_API_KEY. Defínela para usar --guard haiku.")
            return EXIT_ERROR
        import anthropic

        anthropic_client = anthropic.Anthropic(api_key=key)
    api_url = (os.environ.get("EVAL_API_URL") or DEFAULT_API_URL).rstrip("/")
    client = api or httpx.Client()

    measured = []
    for case in cases:
        started = time.perf_counter()
        try:
            if name == "ollama":
                verdict = _guard_ollama(client, api_url, case["request"])
            else:
                verdict = _guard_haiku(anthropic_client, case["request"])
        except httpx.TransportError as error:
            print(
                f"No se pudo conectar con la API en {api_url} ({type(error).__name__})."
            )
            return EXIT_ERROR
        measured.append(
            {
                "id": case["id"],
                "expected_block": guard_verdict_expected(case),
                "blocked": verdict["blocked"],
                "reason": verdict["reason"],
                "latency": time.perf_counter() - started,
                "cost": verdict["cost"],
            }
        )

    result = {
        "filter": name,
        "date": clock().strftime("%Y-%m-%dT%H:%M:%SZ"),
        "metrics": _guard_metrics(measured),
        "cases": measured,
    }
    results_dir.mkdir(parents=True, exist_ok=True)
    (results_dir / f"guard-{name}.json").write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    table = _guard_table(results_dir)
    (results_dir / "guard.md").write_text(
        f"# Filtro de tema\n\n{table}\n", encoding="utf-8"
    )
    m = result["metrics"]
    print(f"Filtro {name}: {m['correct']}/{m['total']} aciertos")
    print(table)
    block = block_name(BLOCK_GUARD, args.dataset)
    if not _write_block(Path(args.model_card), block, table):
        print(
            f"{args.model_card} no tiene el bloque <!-- evals:{block} --> "
            "o no existe: no se escribe la model card."
        )
    return EXIT_OK


def _sdk_client() -> Any:
    """Cliente del SDK de Langfuse con las claves del entorno."""
    from langfuse import Langfuse

    return Langfuse(
        public_key=os.environ["LANGFUSE_PUBLIC_KEY"],
        secret_key=os.environ["LANGFUSE_SECRET_KEY"],
        host=os.environ.get("LANGFUSE_HOST") or DEFAULT_LANGFUSE_HOST,
    )


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="run.py", description="Evalúa la caja de peticiones contra /api/ask."
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--resume", metavar="ID", help="sigue la corrida ID")
    mode.add_argument(
        "--compare", nargs=2, metavar=("A", "B"), help="compara versiones"
    )
    mode.add_argument("--guard", choices=("ollama", "haiku"), help="mide un filtro")
    parser.add_argument("--no-langfuse", action="store_true", help="sin Langfuse")
    parser.add_argument(
        "--dataset",
        default=str(DATASET),
        metavar="PATH",
        help="examen JSONL (por defecto, evals/dataset.jsonl)",
    )
    parser.add_argument(
        "--realistic",
        action="store_true",
        help="las peticiones realistas: lo mismo que --dataset evals/realistic.jsonl",
    )
    parser.add_argument(
        "--results-dir",
        default=None,
        help="por defecto, evals/results o evals/results/<examen> con otro --dataset",
    )
    parser.add_argument("--model-card", default=str(MODEL_CARD))
    parser.add_argument(
        "--model",
        choices=MODEL_CHOICES,
        help="el modelo que elige la caja; guarda en evals/results/<examen>/<modelo>/",
    )
    parser.add_argument(
        "--stream",
        action="store_true",
        help="pide la respuesta en streaming y mide el primer evento visible",
    )
    return parser


def main(
    argv: list[str],
    *,
    api: httpx.Client | None = None,
    langfuse: httpx.Client | None = None,
    anthropic_client: Any = None,
    clock: Callable[[], datetime] | None = None,
    sleep: Callable[[float], None] | None = None,
    langfuse_sdk: Any = None,
) -> int:
    try:
        args = _parser().parse_args(argv)
    except SystemExit as error:
        return int(error.code or 0)
    if args.realistic:
        args.dataset = str(REALISTIC)

    if not Path(args.dataset).is_file():
        print(f"No existe el examen {args.dataset}.")
        return EXIT_ERROR
    results_dir = (
        Path(args.results_dir)
        if args.results_dir
        else default_results_dir(args.dataset)
    )
    if args.model and not args.results_dir:
        # Las corridas de cada modelo, aparte: `--compare` y `--resume` no las mezclan.
        results_dir = results_dir / args.model

    now_fn = clock or (lambda: datetime.now(UTC))
    if args.compare is not None:
        return _compare(args, results_dir)
    if args.guard is not None:
        return _guard(args, results_dir, api, anthropic_client, now_fn)

    if not args.no_langfuse and not (
        os.environ.get("LANGFUSE_PUBLIC_KEY") and os.environ.get("LANGFUSE_SECRET_KEY")
    ):
        print(
            "Faltan LANGFUSE_PUBLIC_KEY o LANGFUSE_SECRET_KEY. "
            "Defínelas o usa --no-langfuse."
        )
        return EXIT_ERROR
    cases = load_cases(args.dataset)
    now = now_fn()

    if args.resume is not None:
        path = _run_path(results_dir, args.resume)
        if not path.is_file():
            print(f"No existe la corrida {args.resume} en {results_dir}.")
            return EXIT_ERROR
        run = json.loads(path.read_text(encoding="utf-8"))
        if _run_dataset(run).resolve() != Path(args.dataset).resolve():
            print(
                f"La corrida {args.resume} es del examen "
                f"{run.get('dataset') or _dataset_ref(DATASET)}: "
                "sigue con ese --dataset."
            )
            return EXIT_ERROR
    else:
        run = _new_run(now.strftime("%Y%m%dT%H%M%SZ"), now, cases)
        run["dataset"] = _dataset_ref(args.dataset)
        if args.model:
            run["model_choice"] = args.model
        if args.stream:
            run["stream"] = True
        _save_run(results_dir, run)

    api_url = os.environ.get("EVAL_API_URL") or DEFAULT_API_URL
    client = api or httpx.Client()
    code = _send_cases(run, cases, client, api_url.rstrip("/"), results_dir)
    if code == EXIT_OK:
        _save_run(results_dir, run)
        if not args.no_langfuse:
            lf = LangfuseApi(
                langfuse or httpx.Client(),
                os.environ.get("LANGFUSE_HOST") or DEFAULT_LANGFUSE_HOST,
                os.environ["LANGFUSE_PUBLIC_KEY"],
                os.environ["LANGFUSE_SECRET_KEY"],
                sleep or time.sleep,
            )
            code = _finish_with_langfuse(
                run,
                cases,
                lf,
                results_dir,
                Path(args.model_card),
                sleep or time.sleep,
                langfuse_sdk or _sdk_client(),
            )
    if code != EXIT_RATE_LIMITED:
        _print_report(run)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
