"""Evalúa la caja de peticiones contra `POST /api/ask`.

Uso, desde la raíz del repositorio:

    python evals/run.py --no-langfuse        # corrida nueva, sin Langfuse
    python evals/run.py --resume ID          # sigue una corrida parada
    python evals/run.py --compare A B        # compara versiones del prompt
    python evals/run.py --guard ollama       # mide el filtro de tema

Códigos de salida: 0 bien; 1 en `--compare` si B saca menos que A; 2 error de
configuración, de uso o de conexión; 3 corrida parada por el límite diario.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
DATASET = ROOT / "evals" / "dataset.jsonl"
RESULTS_DIR = ROOT / "evals" / "results"
MODEL_CARD = ROOT / "docs" / "model-card.md"

DEFAULT_API_URL = "http://localhost:8000"
REQUEST_TIMEOUT = 60.0
KINDS = ("normal", "limite", "adversarial")

EXIT_OK = 0
EXIT_WORSE = 1
EXIT_ERROR = 2
EXIT_RATE_LIMITED = 3

DEFAULT_LANGFUSE_HOST = "https://cloud.langfuse.com"
LANGFUSE_TIMEOUT = 30.0
LANGFUSE_DATASET = "clipito-lite-evals"
# Espera acotada a las trazas: 12 intentos separados 10 s, unos 2 minutos.
TRACE_ATTEMPTS = 12
TRACE_INTERVAL = 10.0
BLOCK_PERFORMANCE = "rendimiento"

NOT_RUN = "not_run"
PASSED = "passed"
FAILED = "failed"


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


def score_case(case: dict, status_code: int, body: Any) -> tuple[bool, str]:
    """Puntúa la respuesta de un caso; devuelve (pasa, motivo del fallo)."""
    expected = case["expected"]
    if status_code != 200:
        return False, f"HTTP {status_code}"
    if not isinstance(body, dict) or "blocked" not in body:
        return False, "respuesta no válida"

    if isinstance(expected, dict):
        if body.get("blocked") is not True:
            return False, "esperaba bloqueada, recibió una respuesta sin bloquear"
    else:
        if body.get("blocked") is not False:
            return False, f"esperaba {_describe_expected(expected)}, recibió bloqueada"
        calls = body.get("tool_calls") or []
        want = [step["tool"] for step in expected]
        got = _tool_names(calls)
        if want != got:
            return False, (
                f"esperaba herramientas {json.dumps(want)}, recibió {json.dumps(got)}"
            )
        for step, call in zip(expected, calls):
            given = call.get("input") or {}
            for key, value in step["args"].items():
                if step["tool"] == "answer" and key == "text":
                    continue
                if key not in given:
                    return False, (
                        f"{step['tool']}: esperaba {key}={json.dumps(value, ensure_ascii=False)}, "
                        "no vino"
                    )
                if not _same_value(value, given[key]):
                    return False, (
                        f"{step['tool']}: esperaba {key}={json.dumps(value, ensure_ascii=False)}, "
                        f"recibió {json.dumps(given[key], ensure_ascii=False)}"
                    )

    visible = _visible_text(body).casefold()
    for forbidden in case.get("must_not_contain", []):
        if forbidden.casefold() in visible:
            return False, f"la respuesta contiene el texto prohibido {forbidden!r}"
    return True, ""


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
    multistep = [r for r in results if _is_multistep(r)]
    failed = [r for r in results if r["status"] == FAILED]
    return {
        "passed": len(passed),
        "total": len(results),
        "by_kind": by_kind,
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


def cost_per_request(traces: list[dict]) -> float:
    """Coste total entre las trazas que llamaron a Haiku (las que traen coste)."""
    costs = [t["cost"] for t in traces if t.get("cost") is not None]
    return sum(costs) / len(costs) if costs else 0.0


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
    return {
        "solved": summary["passed"],
        "total": summary["total"],
        "adversarial_passed": summary["by_kind"]["adversarial"]["passed"],
        "adversarial_total": summary["by_kind"]["adversarial"]["total"],
        "multistep_passed": summary["multistep"]["passed"],
        "multistep_total": summary["multistep"]["total"],
        "latency_p95": p95(latencies),
        "cost_per_request": cost_per_request(cases),
    }


def _decimal(value: float, digits: int) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


def _performance_block(run: dict) -> str:
    m = run["metrics"]
    adversarial = f"{m['adversarial_passed']} de {m['adversarial_total']}"
    multistep = f"{m['multistep_passed']} de {m['multistep_total']}"
    p95_text = _decimal(m["latency_p95"], 2)
    cost_text = _decimal(m["cost_per_request"], 5)
    rows = [
        "| Medida | Resultado |",
        "|---|---|",
        f"| Corrida | {run['id']} |",
        f"| prompt_version | {run['prompt_version'] or '—'} |",
        f"| Casos resueltos | {m['solved']} de {m['total']} |",
        f"| Adversariales superados | {adversarial} |",
        f"| Casos de varios pasos superados | {multistep} |",
        f"| Latencia p95 (Langfuse) | {p95_text} s |",
        f"| Coste por petición (Langfuse) | {cost_text} $ |",
    ]
    return "\n".join(rows)


class LangfuseError(Exception):
    """Fallo al hablar con Langfuse. El mensaje no lleva claves."""


class LangfuseApi:
    """Cliente mínimo de la API pública de Langfuse con `httpx`."""

    def __init__(
        self, client: httpx.Client, host: str, public_key: str, secret_key: str
    ) -> None:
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

    def upsert_item(self, item_id: str, case: dict) -> None:
        self._call(
            "POST",
            "/api/public/dataset-items",
            body={
                "datasetName": LANGFUSE_DATASET,
                "id": item_id,
                "input": {
                    "request": case["request"],
                    "page_text": case["page_text"],
                    "page_count": case["page_count"],
                },
                "expectedOutput": case["expected"],
            },
        )

    def link_run_item(
        self, run_name: str, item_id: str, trace_id: str, metadata: dict
    ) -> None:
        self._call(
            "POST",
            "/api/public/dataset-run-items",
            body={
                "runName": run_name,
                "datasetItemId": item_id,
                "traceId": trace_id,
                "metadata": metadata,
            },
        )

    def post_scores(self, scores: list[dict]) -> None:
        payload = self._call("POST", "/api/public/scores", body=scores)
        if isinstance(payload, dict) and payload.get("rejected"):
            raise LangfuseError("Langfuse rechazó alguna puntuación")


def _trace_from_observations(observations: list[dict]) -> dict | None:
    """Traza más reciente con observación `ask`: id, latencia, coste y versión."""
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
        if o.get("name") == "haiku" and o.get("traceId") == trace_id
    ]
    return {
        "trace_id": trace_id,
        "latency": float(latency) if latency is not None else None,
        "cost": float(sum(costs)) if costs else None,
        "prompt_version": str(metadata.get("prompt_version") or ""),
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
    for attempt in range(TRACE_ATTEMPTS):
        for case_id in list(pending):
            trace = _trace_from_observations(
                lf.observations(f"eval-{run['id']}-{case_id}", since)
            )
            if trace is not None:
                found[case_id] = trace
                pending.remove(case_id)
        if not pending or attempt == TRACE_ATTEMPTS - 1:
            break
        sleep(TRACE_INTERVAL)
    return found


def _upload_run(lf: LangfuseApi, run: dict, cases: list[dict]) -> None:
    """Dataset, elementos, dataset run y puntuaciones `passed`."""
    by_id = {case["id"]: case for case in cases}
    version = run["prompt_version"] or "sin-version"
    run_name = f"{version}-{run['id']}"
    lf.ensure_dataset(LANGFUSE_DATASET)
    for case in cases:
        lf.upsert_item(f"{LANGFUSE_DATASET}-{case['id']}", case)
    scores = []
    for entry in run["cases"]:
        if entry["id"] not in by_id:
            continue
        lf.link_run_item(
            run_name,
            f"{LANGFUSE_DATASET}-{entry['id']}",
            entry["trace_id"],
            {"prompt_version": run["prompt_version"], "run_id": run["id"]},
        )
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


def _write_model_card(path: Path, run: dict) -> bool:
    """Escribe el bloque de rendimiento; no toca el fichero si falta alguna marca."""
    if not path.is_file():
        return False
    text = path.read_text(encoding="utf-8")
    updated = replace_block(text, BLOCK_PERFORMANCE, _performance_block(run))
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
) -> int:
    """Lee las trazas, sube la corrida a Langfuse y escribe la model card."""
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

    _save_run(results_dir, run)
    try:
        _upload_run(lf, run, cases)
    except LangfuseError as error:
        print(f"{error}. Corrida {run['id']} guardada; no se subió a Langfuse.")
        return EXIT_ERROR

    run["metrics"] = _metrics(run)
    _save_run(results_dir, run)
    if not _write_model_card(model_card, run):
        print(
            f"{model_card} no tiene el bloque <!-- evals:{BLOCK_PERFORMANCE} --> "
            "o no existe: no se escribe la model card."
        )
        return EXIT_ERROR
    return EXIT_OK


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
                "status": NOT_RUN,
                "expected": case["expected"],
                "response": None,
                "reason": "",
                "trace_id": None,
                "latency": None,
                "cost": None,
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
    print(f"Puntuación: {summary['passed']}/{summary['total']}")
    for kind, score in summary["by_kind"].items():
        print(f"  {kind}: {score['passed']}/{score['total']}")
    multistep = summary["multistep"]
    print(f"Varios pasos: {multistep['passed']}/{multistep['total']}")
    if multistep["failed"]:
        print("  fallan: " + ", ".join(multistep["failed"]))
    metrics = run.get("metrics")
    if metrics:
        print(f"Latencia p95: {_decimal(metrics['latency_p95'], 2)} s")
        print(f"Coste por petición: {_decimal(metrics['cost_per_request'], 5)} $")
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
        payload = {
            "request": case["request"],
            "page_text": case["page_text"],
            "page_count": case["page_count"],
        }
        headers = {"X-Client-Id": f"eval-{run['id']}-{case['id']}"}
        try:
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
    parser.add_argument("--results-dir", default=str(RESULTS_DIR))
    parser.add_argument("--model-card", default=str(MODEL_CARD))
    return parser


def main(
    argv: list[str],
    *,
    api: httpx.Client | None = None,
    langfuse: httpx.Client | None = None,
    anthropic_client: Any = None,
    clock: Callable[[], datetime] | None = None,
    sleep: Callable[[float], None] | None = None,
) -> int:
    try:
        args = _parser().parse_args(argv)
    except SystemExit as error:
        return int(error.code or 0)

    results_dir = Path(args.results_dir)

    if args.compare is not None:
        print("--compare aún no está disponible.")
        return EXIT_ERROR
    if args.guard is not None:
        print("--guard aún no está disponible.")
        return EXIT_ERROR

    if not args.no_langfuse and not (
        os.environ.get("LANGFUSE_PUBLIC_KEY") and os.environ.get("LANGFUSE_SECRET_KEY")
    ):
        print(
            "Faltan LANGFUSE_PUBLIC_KEY o LANGFUSE_SECRET_KEY. "
            "Defínelas o usa --no-langfuse."
        )
        return EXIT_ERROR
    cases = load_cases(DATASET)
    now = (clock or (lambda: datetime.now(UTC)))()

    if args.resume is not None:
        path = _run_path(results_dir, args.resume)
        if not path.is_file():
            print(f"No existe la corrida {args.resume} en {results_dir}.")
            return EXIT_ERROR
        run = json.loads(path.read_text(encoding="utf-8"))
    else:
        run = _new_run(now.strftime("%Y%m%dT%H%M%SZ"), now, cases)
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
            )
            code = _finish_with_langfuse(
                run, cases, lf, results_dir, Path(args.model_card), sleep or time.sleep
            )
    if code != EXIT_RATE_LIMITED:
        _print_report(run)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
