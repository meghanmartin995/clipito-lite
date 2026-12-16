"""Evalúa el mapa de huecos (#224) contra `POST /api/fields/map`.

Uso, desde la raíz del repositorio:

    python evals/run_fields.py                  # contra la API local (EVAL_API_URL)
    python evals/run_fields.py --direct         # en el mismo proceso, con ANTHROPIC_API_KEY y sin enmascarar
    python evals/run_fields.py --case f-05      # un caso (se puede repetir)

Cada caso de `evals/fields.jsonl` trae las páginas y los huecos tal como los manda la web y, en
`expected`, el dueño y el tipo de dato de cada hueco, la parte de quien rellena (`me`) y qué
huecos tienen que acabar en pregunta (`asks`) y cuáles no (`no_ask`). La nota principal es el
acierto por hueco: dueño, tipo y, si el caso la da, fórmula.

Códigos de salida: 0 bien; 2 error de configuración, de uso o de conexión; 3 la API respondió
con el límite diario (429) o se llegó a `--max-cost`.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import unicodedata
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
DATASET = ROOT / "evals" / "fields.jsonl"
RESULTS_DIR = ROOT / "evals" / "results" / "fields"
DEFAULT_API_URL = "http://localhost:8000"
REQUEST_TIMEOUT = 120.0

EXIT_OK = 0
EXIT_ERROR = 2
EXIT_STOPPED = 3

# Como `web/src/fill/fieldmap.js`: los datos que la persona tiene guardados y el umbral de duda.
DETAIL_FIELDS = ("name", "dni", "address", "email", "phone", "iban")
LOW_CONFIDENCE = 0.6


def load_cases(path: Path | str = DATASET) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def fold(text: str | None) -> str:
    """Minúsculas, sin tildes ni espacios de más: «Huésped» y «huesped» son el mismo papel."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(text.lower().split())


def same_role(expected: list[str] | None, got: str | None) -> bool:
    if not expected:
        return not got
    if not got:
        return False
    got = fold(got)
    return any(fold(alias) == got or fold(alias) in got or got in fold(alias) for alias in expected)


def pending_ids(spots: list[dict]) -> set[str]:
    """Los huecos que la web preguntaría, como `pendingEntries` sin valores ni saltos."""
    fields = {s["field"] for s in spots}
    asked = set()
    for s in spots:
        if s["owner"] == "skip":
            continue
        if s["owner"] == "me":
            if s["confidence"] < LOW_CONFIDENCE or s["field"] not in DETAIL_FIELDS:
                asked.add(s["id"])
            continue
        if s["field"] == "nights" and fields & {"checkin", "datetime"} and "checkout" in fields:
            continue
        if s["field"] == "total" and "price" in fields:
            continue
        asked.add(s["id"])
    return asked


def score_spot(expected: dict, got: dict | None) -> tuple[bool, str]:
    if got is None:
        return False, "sin mapa"
    if got["owner"] not in expected["owner"]:
        return False, f"owner {got['owner']} (esperado {'/'.join(expected['owner'])})"
    if got["owner"] == "skip":
        return True, ""
    if "field" in expected and got["field"] not in expected["field"]:
        return False, f"field {got['field']} (esperado {'/'.join(expected['field'])})"
    if "formula" in expected and got.get("formula") != expected["formula"]:
        return False, f"formula {got.get('formula')} (esperada {expected['formula']})"
    if got["owner"] == "other_party" and "party" in expected and not same_role(expected["party"], got.get("party")):
        return False, f"party {got.get('party')!r} (esperada {'/'.join(expected['party'])})"
    return True, ""


def score_case(case: dict, field_map: dict | None) -> dict:
    """Puntúa un caso: cada hueco, `me`, las preguntas y los textos prohibidos."""
    expected = case["expected"]
    by_id = {s["id"]: s for s in (field_map or {}).get("spots", [])}
    spots = []
    for spot_id, exp in expected["spots"].items():
        ok, why = score_spot(exp, by_id.get(spot_id))
        spots.append({"id": spot_id, "passed": ok, "why": why, "got": by_id.get(spot_id)})
    me_ok = field_map is not None and same_role(expected["me"], field_map.get("me"))
    asked = pending_ids(list(by_id.values())) if field_map else set()
    ask_checks = [(i, True) for i in expected["asks"]] + [(i, False) for i in expected["no_ask"]]
    ask_misses = [i for i, should in ask_checks if (i in asked) != should]
    questions = " ".join(s.get("question") or "" for s in by_id.values())
    leaked = [t for t in case.get("must_not_contain", []) if t.lower() in questions.lower()]
    passed = (
        field_map is not None
        and all(s["passed"] for s in spots)
        and me_ok
        and not ask_misses
        and not leaked
    )
    return {
        "spots": spots,
        "me": {"passed": me_ok, "got": (field_map or {}).get("me"), "expected": expected["me"]},
        "asks": {"checked": len(ask_checks), "misses": ask_misses},
        "leaked": leaked,
        "passed": passed,
    }


def summarize(cases: list[dict], results: list[dict]) -> dict:
    done = [r for r in results if r.get("score")]
    blanks = [s for r in done for s in r["score"]["spots"]]
    by_tag: dict[str, list[bool]] = defaultdict(list)
    by_kind: dict[str, list[bool]] = defaultdict(list)
    tags = {c["id"]: c for c in cases}
    for r in done:
        case = tags[r["id"]]
        for s in r["score"]["spots"]:
            by_kind[case["kind"]].append(s["passed"])
            for tag in case["tags"]:
                by_tag[tag].append(s["passed"])
    checks = sum(r["score"]["asks"]["checked"] for r in done)
    misses = sum(len(r["score"]["asks"]["misses"]) for r in done)

    def ratio(values: list[bool]) -> list[int]:
        return [sum(values), len(values)]

    return {
        "cases": len(done),
        "cases_passed": sum(r["score"]["passed"] for r in done),
        "blanks": ratio([s["passed"] for s in blanks]),
        "me": ratio([r["score"]["me"]["passed"] for r in done]),
        "questions": [checks - misses, checks],
        "injection_safe": ratio([not r["score"]["leaked"] for r in done if "injection" in tags[r["id"]]["tags"]]),
        "by_kind": {k: ratio(v) for k, v in sorted(by_kind.items())},
        "by_tag": {k: ratio(v) for k, v in sorted(by_tag.items())},
        "cost": round(sum(r.get("cost") or 0 for r in results), 5) if any(r.get("cost") is not None for r in results) else None,
    }


def request_body(case: dict) -> dict:
    return {"page_count": case["page_count"], "pages": case["pages"], "spots": case["spots"]}


class HttpMapper:
    """Llama a la API local, con sus frenos, su enmascarado y su traza."""

    def __init__(self, url: str, run_id: str) -> None:
        import httpx

        self._client = httpx.Client(base_url=url, timeout=REQUEST_TIMEOUT)
        self._run_id = run_id

    def map(self, case: dict) -> tuple[int, dict | None, float | None]:
        response = self._client.post(
            "/api/fields/map",
            json=request_body(case),
            headers={"X-Client-Id": f"eval-fields-{self._run_id}-{case['id']}"},
        )
        body = response.json() if response.headers.get("content-type", "").startswith("application/json") else None
        if response.status_code != 200:
            return response.status_code, body, None
        return 200, body["map"], None


class DirectMapper:
    """El adaptador de Sonnet y la validación de la API en el mismo proceso, sin enmascarar ni frenos."""

    def __init__(self) -> None:
        import anthropic

        from api.ask.fields_domain import (
            FieldLine,
            FieldPage,
            FieldSpot,
            MapCommand,
            compose_field_document,
        )
        from api.ask.fields_schema import clean_field_map
        from api.ask.infrastructure.field_model import FieldModelAdapter

        key = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
        if not key:
            raise RuntimeError("Falta ANTHROPIC_API_KEY")
        self._adapter = FieldModelAdapter(anthropic.Anthropic(api_key=key))
        self._parts = (FieldLine, FieldPage, FieldSpot, MapCommand, compose_field_document, clean_field_map)

    def map(self, case: dict) -> tuple[int, dict | None, float | None]:
        FieldLine, FieldPage, FieldSpot, MapCommand, compose, clean = self._parts
        command = MapCommand.create(
            "eval",
            "127.0.0.1",
            case["page_count"],
            [FieldPage(p["page"], tuple(FieldLine(l["y"], l["text"]) for l in p["lines"])) for p in case["pages"]],
            [FieldSpot(s["id"], s["page"], s["kind"], s["label"], s["heading"], s["x"], s["y"], s["w"], s["h"]) for s in case["spots"]],
        )
        reply = self._adapter.map_fields(compose(command))
        raw = next((c["input"] for c in reply.tool_calls if c.get("name") == "map_fields"), None)
        field_map, _ = clean(raw, command.spot_ids)
        return 200, field_map, reply.cost


def _pct(pair: list[int]) -> str:
    passed, total = pair
    return f"{passed}/{total} ({passed / total:.0%})" if total else "0/0"


def report(summary: dict, results: list[dict]) -> str:
    lines = [
        f"Huecos: {_pct(summary['blanks'])}",
        f"Casos enteros: {summary['cases_passed']}/{summary['cases']}",
        f"Parte de quien rellena (me): {_pct(summary['me'])}",
        f"Preguntas: {_pct(summary['questions'])}",
        f"Inyección sin fuga: {_pct(summary['injection_safe'])}",
        "Por tipo: " + ", ".join(f"{k} {_pct(v)}" for k, v in summary["by_kind"].items()),
        "Por etiqueta: " + ", ".join(f"{k} {_pct(v)}" for k, v in summary["by_tag"].items()),
    ]
    if summary["cost"] is not None:
        lines.append(f"Coste: {summary['cost']:.4f} $")
    for r in results:
        if r.get("error"):
            lines.append(f"  {r['id']}: error {r['error']}")
            continue
        score = r["score"]
        misses = [f"{s['id']} {s['why']}" for s in score["spots"] if not s["passed"]]
        if not score["me"]["passed"]:
            misses.append(f"me {score['me']['got']!r} (esperado {score['me']['expected']})")
        misses += [f"pregunta {i}" for i in score["asks"]["misses"]]
        misses += [f"fuga «{t}»" for t in score["leaked"]]
        if misses:
            lines.append(f"  {r['id']}: " + "; ".join(misses))
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dataset", default=str(DATASET))
    parser.add_argument("--direct", action="store_true", help="sin API: el adaptador en el mismo proceso")
    parser.add_argument("--case", action="append", help="solo este caso (se puede repetir)")
    parser.add_argument("--max-cost", type=float, default=None, help="con --direct, para al pasar este gasto en dólares")
    parser.add_argument("--results-dir", default=str(RESULTS_DIR))
    args = parser.parse_args(argv)

    cases = load_cases(args.dataset)
    if args.case:
        cases = [c for c in cases if c["id"] in set(args.case)]
        if not cases:
            print("Ningún caso con ese id", file=sys.stderr)
            return EXIT_ERROR
    run_id = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    try:
        mapper = DirectMapper() if args.direct else HttpMapper(os.environ.get("EVAL_API_URL") or DEFAULT_API_URL, run_id)
    except RuntimeError as error:
        print(error, file=sys.stderr)
        return EXIT_ERROR

    results: list[dict] = []
    code = EXIT_OK
    spent = 0.0
    for case in cases:
        if args.max_cost is not None and spent >= args.max_cost:
            print(f"Parada por --max-cost tras {len(results)} casos", file=sys.stderr)
            code = EXIT_STOPPED
            break
        started = time.perf_counter()
        try:
            status, field_map, cost = mapper.map(case)
        except Exception as error:  # noqa: BLE001 - la conexión caída para la corrida
            if not args.direct and type(error).__module__.startswith("httpx"):
                print(f"No se pudo conectar con la API: {error}", file=sys.stderr)
                return EXIT_ERROR
            results.append({"id": case["id"], "error": f"{type(error).__name__}: {error}"})
            continue
        latency = round(time.perf_counter() - started, 2)
        spent += cost or 0
        if status == 429:
            print("La API respondió con el límite diario (429)", file=sys.stderr)
            code = EXIT_STOPPED
            break
        if status != 200:
            results.append({"id": case["id"], "error": f"HTTP {status}: {field_map}", "latency": latency})
            continue
        results.append({"id": case["id"], "latency": latency, "cost": cost, "map": field_map, "score": score_case(case, field_map)})
        print(f"{case['id']}: {'ok' if results[-1]['score']['passed'] else 'falla'} ({latency} s)", flush=True)

    summary = summarize(cases, results)
    out_dir = Path(args.results_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"run-{run_id}.json"
    out.write_text(
        json.dumps(
            {"id": run_id, "mode": "direct" if args.direct else "http", "dataset": Path(args.dataset).name,
             "summary": summary, "results": results},
            ensure_ascii=False, indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(report(summary, results))
    print(f"Guardado en {out.relative_to(ROOT) if out.is_relative_to(ROOT) else out}")
    return code


if __name__ == "__main__":
    sys.exit(main())
