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
import os
import sys
from collections.abc import Callable
from datetime import UTC, datetime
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
    if not args.no_langfuse:
        print("La corrida con Langfuse aún no está disponible; usa --no-langfuse.")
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
    if code != EXIT_RATE_LIMITED:
        _print_report(run)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
