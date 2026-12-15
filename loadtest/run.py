"""Prueba de carga de `POST /api/ask` contra una API local con el modelo simulado.

Uso, desde la raíz: `python loadtest/run.py [--users 10] [--duration 60] [--output RUTA]`.
No importa `api/`: habla con la API por HTTP. Salida: 0 objetivo cumplido, 1 no cumplido,
2 API no preparada o argumentos no válidos.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import threading
import time
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from urllib.parse import urlparse

import httpx

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
# Contrato con el modelo simulado de la API (`ASK_MODEL=fake`).
FAKE_TOOL_CALLS = [{"name": "fill", "input": {}}, {"name": "sign", "input": {}}]
PAYLOAD = {
    "request": "¿Puedes rellenar este documento con mis datos?",
    "page_text": "Nombre: ______ Apellidos: ______ Fecha: ______",
    "page_count": 1,
}
REQUEST_TIMEOUT = 30.0
Sample = tuple[float, str]


def percentile(values: list[float], p: float) -> float:
    """Percentil `p` (0-100) por rango más cercano; 0 si no hay valores."""
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = max(1, math.ceil(p / 100 * len(ordered)))
    return ordered[rank - 1]


def summarize(
    samples: list[Sample],
    url: str,
    users: int,
    duration_seconds: float,
    started_at: str,
) -> dict:
    codes = Counter(code for _, code in samples)
    requests = len(samples)
    errors = sum(count for code, count in codes.items() if code != "200")
    latencies = [latency for latency, _ in samples]
    return {
        "url": url,
        "users": users,
        "duration_seconds": duration_seconds,
        "started_at": started_at,
        "requests": requests,
        "errors": errors,
        "error_rate": round(errors / requests, 4) if requests else 1.0,
        "rps": round(requests / duration_seconds, 1) if duration_seconds > 0 else 0.0,
        "p50_ms": round(percentile(latencies, 50), 1),
        "p95_ms": round(percentile(latencies, 95), 1),
        "status_codes": dict(sorted(codes.items())),
    }


def meets_objective(summary: dict, max_p95_ms: float, max_error_rate: float) -> bool:
    return (
        summary["requests"] > 0
        and summary["error_rate"] <= max_error_rate
        and summary["p95_ms"] <= max_p95_ms
    )


def markdown_row(summary: dict) -> str:
    header = (
        "| Fecha | Usuarios | Duración (s) | Peticiones | RPS | p50 (ms) | p95 (ms) | Errores |\n"
        "| --- | --- | --- | --- | --- | --- | --- | --- |\n"
    )
    row = (
        f"| {summary['started_at'][:10]} | {summary['users']} | {summary['duration_seconds']} "
        f"| {summary['requests']} | {summary['rps']} | {summary['p50_ms']} "
        f"| {summary['p95_ms']} | {summary['errors']} |"
    )
    return header + row


def _is_local(url: str) -> bool:
    try:
        host = urlparse(url).hostname
    except ValueError:
        return False
    return host in LOCAL_HOSTS


def _fail(message: str) -> int:
    print(f"Error: {message}", file=sys.stderr)
    return 2


def check_ready(client: httpx.Client, base: str) -> str | None:
    """Mensaje con la causa si la API no está preparada para la carga; `None` si lo está."""
    try:
        health = client.get(f"{base}/healthz")
    except httpx.HTTPError as error:
        return f"/healthz no responde ({type(error).__name__})"
    if health.status_code != 200:
        return f"/healthz responde {health.status_code}"
    try:
        first = client.post(
            f"{base}/api/ask", json=PAYLOAD, headers={"X-Client-Id": "loadtest-check"}
        )
    except httpx.HTTPError as error:
        return f"POST /api/ask no responde ({type(error).__name__})"
    if first.status_code == 429:
        return (
            "la primera petición responde 429: sube ASK_LIMIT_PER_CLIENT, "
            "ASK_LIMIT_PER_IP y ASK_LIMIT_APP"
        )
    if first.status_code != 200:
        return f"la primera petición responde {first.status_code}"
    try:
        calls = first.json().get("tool_calls")
    except ValueError:
        calls = None
    if calls != FAKE_TOOL_CALLS:
        return "la respuesta no es la del modelo simulado: arranca la API con ASK_MODEL=fake"
    return None


def _worker(
    client: httpx.Client, base: str, number: int, deadline: float, samples: list[Sample]
) -> None:
    headers = {"X-Client-Id": f"loadtest-{number}"}
    local: list[Sample] = []
    while time.monotonic() < deadline:
        start = time.perf_counter()
        try:
            response = client.post(f"{base}/api/ask", json=PAYLOAD, headers=headers)
            code = str(response.status_code)
        except httpx.HTTPError:
            code = "network"
        local.append(((time.perf_counter() - start) * 1000, code))
    samples.extend(local)


def run_load(
    base: str, users: int, duration: int, client_factory: Callable[[], httpx.Client]
) -> tuple[list[Sample], float]:
    samples: list[Sample] = []
    lock = threading.Lock()

    def run_user(number: int) -> None:
        local: list[Sample] = []
        with client_factory() as client:
            _worker(client, base, number, deadline, local)
        with lock:
            samples.extend(local)

    started = time.monotonic()
    deadline = started + duration
    with ThreadPoolExecutor(max_workers=users) as pool:
        list(pool.map(run_user, range(users)))
    return samples, time.monotonic() - started


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Prueba de carga de POST /api/ask")
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--users", type=int, default=10)
    parser.add_argument("--duration", type=int, default=60, help="segundos")
    parser.add_argument("--output", help="ruta del JSON con el resumen")
    parser.add_argument("--max-p95-ms", type=float, default=2000)
    parser.add_argument("--max-error-rate", type=float, default=0.0)
    return parser


def main(
    argv: list[str] | None = None,
    client_factory: Callable[[], httpx.Client] | None = None,
) -> int:
    args = build_parser().parse_args(argv)
    if not _is_local(args.url):
        return _fail("la URL debe tener el host localhost, 127.0.0.1 o ::1")
    if args.users < 1 or args.duration < 1:
        return _fail("--users y --duration deben ser al menos 1")
    base = args.url.rstrip("/")
    factory = client_factory or (lambda: httpx.Client(timeout=REQUEST_TIMEOUT))

    with factory() as client:
        problem = check_ready(client, base)
    if problem:
        return _fail(problem)

    started_at = datetime.now(UTC).isoformat(timespec="seconds")
    samples, elapsed = run_load(base, args.users, args.duration, factory)
    summary = summarize(samples, args.url, args.users, round(elapsed, 1), started_at)
    print(markdown_row(summary))
    print(f"Códigos: {summary['status_codes']}")
    if args.output:
        with open(args.output, "w", encoding="utf-8") as handle:
            json.dump(summary, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
    return 0 if meets_objective(summary, args.max_p95_ms, args.max_error_rate) else 1


if __name__ == "__main__":
    sys.exit(main())
