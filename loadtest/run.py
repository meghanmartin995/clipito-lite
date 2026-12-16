"""Prueba de carga de `POST /api/ask`: con el modelo simulado o con Claude Haiku de verdad.

Uso, desde la raíz:

    python loadtest/run.py [--users 10] [--duration 60] [--output RUTA]
    python loadtest/run.py --model real --max-spend-usd 0.30 --users 5 --duration 60
    python loadtest/run.py --probe --url https://clipito-lite-api.onrender.com --asks 5

El modo simulado (por defecto) y el real solo admiten una API local. La sonda (`--probe`)
mide una API remota sin cambiar su configuración. El modo real y la sonda gastan: antes de
enviar nada leen lo gastado en el registro (`loadtest/results/real-spend.json`) y no pasan
del tope de 0,50 $ entre todas las corridas. No importa `api/`: habla con la API por HTTP y
no lee ninguna clave. Salida: 0 objetivo cumplido, 1 no cumplido, 2 API no preparada,
argumentos no válidos o sin tope de gasto.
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
from pathlib import Path
from urllib.parse import urlparse

import httpx

ROOT = Path(__file__).resolve().parents[1]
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

# Modo real y sonda.
REAL_REQUESTS_PATH = ROOT / "loadtest" / "real_requests.json"
DEFAULT_LEDGER = ROOT / "loadtest" / "results" / "real-spend.json"
# Tope de todas las corridas reales y sondas juntas, en dólares.
SPEND_CEILING_USD = 0.50
# Coste máximo de una petición a Claude Haiku 5.5 (0,10 $ y 0,50 $ por millón de tokens de
# entrada y de salida): 8000 tokens de entrada sin caché y los 1024 de salida que permite la
# API dan 0,0013 $; se redondea hacia arriba. Sirve de reserva por petición en vuelo y de
# estimación si `/metrics` no responde.
WORST_CASE_REQUEST_USD = 0.002
METRICS_POLL_SECONDS = 0.5
COST_METRIC = "ask_cost_dollars_total"
REAL_MODEL_PREFIX = "claude-"
# Objetivo del modo real: el de Langfuse en el PRD (p95 por debajo de 5 s).
REAL_MAX_P95_MS = 5000.0
PROBE_MAX_ASKS = 10
PROBE_WARM_HEALTHZ = 3
PROBE_TIMEOUT = 120.0
MAX_PAGE_TEXT = 12_000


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


# --- Modo real y sonda -------------------------------------------------------------------


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(moment: datetime) -> str:
    return moment.isoformat(timespec="seconds")


def run_id(moment: datetime) -> str:
    return moment.strftime("%Y%m%dT%H%M%SZ")


def document_text(pages: list[dict], current: int) -> str:
    """Texto del documento como lo manda la web: cada página tras su línea «Página N»."""
    blocks = [
        f"Página {page['n']}{' (actual)' if page['n'] == current else ''}\n{page['text']}"
        for page in pages
    ]
    return "\n\n".join(blocks)[:MAX_PAGE_TEXT]


def load_real_payloads(path: Path = REAL_REQUESTS_PATH) -> list[dict]:
    """Cuerpos de `POST /api/ask` de las peticiones de muestra, en su orden."""
    data = json.loads(path.read_text(encoding="utf-8"))
    pages = data["pages"]
    return [
        {
            "request": item["request"],
            "page_text": document_text(pages, item["current_page"]),
            "page_count": data["page_count"],
        }
        for item in data["requests"]
    ]


class LedgerError(Exception):
    """El registro de gasto existe pero no se puede leer."""


def read_ledger(path: Path) -> dict:
    """Registro de gasto; uno vacío si no existe."""
    if not path.exists():
        return {"ceiling_usd": SPEND_CEILING_USD, "runs": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        runs = data["runs"]
        for run in runs:
            float(run["spent_usd"])
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise LedgerError(str(path)) from error
    return data


def ledger_spent(ledger: dict) -> float:
    return round(sum(float(run["spent_usd"]) for run in ledger["runs"]), 6)


def append_ledger(path: Path, ledger: dict, entry: dict) -> None:
    ledger = {
        "ceiling_usd": SPEND_CEILING_USD,
        "runs": [*ledger["runs"], entry],
    }
    ledger["spent_usd"] = ledger_spent(ledger)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(ledger, indent=2, ensure_ascii=False) + "\n", "utf-8")


def read_cost_metric(client: httpx.Client, base: str) -> float | None:
    """Coste acumulado que la API publica en `/metrics`; `None` si no se puede leer."""
    try:
        response = client.get(f"{base}/metrics")
    except httpx.HTTPError:
        return None
    if response.status_code != 200:
        return None
    for line in response.text.splitlines():
        if line.startswith(COST_METRIC + " "):
            try:
                value = float(line.split()[1])
            except (IndexError, ValueError):
                return None
            return value if math.isfinite(value) else None
    return None


class SpendGuard:
    """Gasto de la corrida y freno: medido en `/metrics` o estimado por respuesta del modelo.

    Para cuando el gasto más una reserva (una petición en vuelo por usuario, al coste máximo)
    llega al tope. Entre dos lecturas de `/metrics`, cada respuesta del modelo suma el coste
    máximo, así que el freno no espera a la lectura siguiente.
    """

    def __init__(self, cap: float, users: int, baseline: float | None) -> None:
        self.cap = cap
        self.reserve = users * WORST_CASE_REQUEST_USD
        self._baseline = baseline
        self._measured = 0.0
        self._source = "metrics" if baseline is not None else "estimate"
        self._replies_total = 0
        self._replies_since_read = 0
        self._lock = threading.Lock()
        self.stop = threading.Event()

    @property
    def source(self) -> str:
        return self._source

    def on_reply(self, model_reply: bool) -> None:
        with self._lock:
            if model_reply:
                self._replies_total += 1
                self._replies_since_read += 1
            self._check()

    def replies(self) -> int:
        with self._lock:
            return self._replies_total

    def update(self, value: float | None, replies_before: int | None = None) -> None:
        """Nueva lectura de `/metrics`; sin lectura válida, el gasto pasa a estimado.

        `replies_before` son las respuestas del modelo recibidas antes de pedir la lectura:
        su coste ya está en ella. Las llegadas después pueden no estarlo y siguen contando
        al coste máximo hasta la lectura siguiente.
        """
        with self._lock:
            if self._source == "metrics" and value is not None:
                self._measured = max(0.0, value - self._baseline)
                before = (
                    self._replies_total if replies_before is None else replies_before
                )
                self._replies_since_read = max(0, self._replies_total - before)
            else:
                self._source = "estimate"
            self._check()

    def spent(self) -> float:
        with self._lock:
            return self._spent()

    def _spent(self) -> float:
        if self._source == "metrics":
            return self._measured + self._replies_since_read * WORST_CASE_REQUEST_USD
        return self._replies_total * WORST_CASE_REQUEST_USD

    def _check(self) -> None:
        if self._spent() + self.reserve >= self.cap:
            self.stop.set()


def _label(response: httpx.Response) -> str:
    """Código de la respuesta y, si la API lo da, su código de error: `429:rate_limited`."""
    if response.status_code == 200:
        return "200"
    try:
        error = response.json().get("error")
    except (ValueError, AttributeError):
        error = None
    return f"{response.status_code}:{error}" if error else str(response.status_code)


def _model_of(response: httpx.Response) -> str | None:
    try:
        model = response.json().get("model")
    except (ValueError, AttributeError):
        return None
    return model if isinstance(model, str) and model else None


def _blocked(response: httpx.Response) -> bool:
    try:
        return response.json().get("blocked") is True
    except (ValueError, AttributeError):
        return False


def _route_of(response: httpx.Response) -> str | None:
    """Ruta que dio la API: `rules` (sin modelo) o `llm`; `None` si no la da."""
    try:
        route = response.json().get("route")
    except (ValueError, AttributeError):
        return None
    return route if route in ("rules", "llm") else None


class Tally:
    """Respuestas del modelo, de la ruta de reglas y bloqueadas de una corrida real."""

    def __init__(self) -> None:
        self.replies = 0
        self.blocked = 0
        self.rules = 0
        self.llm = 0
        self._lock = threading.Lock()

    def add(self, response: httpx.Response | None) -> bool:
        """Suma la respuesta; dice si la dio el modelo."""
        if response is None or response.status_code != 200:
            return False
        model = _model_of(response) is not None
        route = _route_of(response)
        with self._lock:
            self.replies += model
            self.blocked += _blocked(response)
            self.rules += route == "rules"
            self.llm += route == "llm"
        return model


Check = tuple[float, httpx.Response]


def check_ready_real(
    client: httpx.Client, base: str, payloads: list[dict], client_id: str
) -> tuple[str | None, list[Check]]:
    """Causa si la API no está preparada para la carga real (o `None`) y las peticiones de
    prueba, cada una con su latencia en milisegundos.

    Envía las peticiones de muestra en orden hasta que una llega al modelo: las que resuelve
    la ruta de reglas o para el filtro de tema no dicen qué modelo usa la API.
    """
    try:
        health = client.get(f"{base}/healthz")
    except httpx.HTTPError as error:
        return f"/healthz no responde ({type(error).__name__})", []
    if health.status_code != 200:
        return f"/healthz responde {health.status_code}", []
    checks: list[Check] = []
    for payload in payloads:
        start = time.perf_counter()
        try:
            response = client.post(
                f"{base}/api/ask", json=payload, headers={"X-Client-Id": client_id}
            )
        except httpx.HTTPError as error:
            return f"POST /api/ask no responde ({type(error).__name__})", checks
        checks.append(((time.perf_counter() - start) * 1000, response))
        if not _answered_without_model(response):
            return _real_problem(response), checks
    return "ninguna petición de prueba llegó al modelo", checks


def _answered_without_model(response: httpx.Response) -> bool:
    """200 sin modelo: la planeó la ruta de reglas o la paró el filtro de tema."""
    return (
        response.status_code == 200
        and _model_of(response) is None
        and (_route_of(response) == "rules" or _blocked(response))
    )


def _real_problem(first: httpx.Response) -> str | None:
    """Causa por la que la respuesta de prueba no sirve para la carga real."""
    if first.status_code == 429:
        return (
            f"la primera petición responde {_label(first)}: sube ASK_LIMIT_PER_CLIENT, "
            "ASK_LIMIT_PER_IP, ASK_LIMIT_APP y ASK_MONTHLY_BUDGET_USD"
        )
    if first.status_code != 200:
        return f"la primera petición responde {_label(first)}"
    model = _model_of(first) or ""
    if not model.startswith(REAL_MODEL_PREFIX):
        return "la API no responde con Claude: arráncala con ANTHROPIC_API_KEY y sin ASK_MODEL"
    return None


def run_real_load(
    base: str,
    users: int,
    duration: int,
    client_factory: Callable[[], httpx.Client],
    payloads: list[dict],
    guard: SpendGuard,
    prefix: str,
    tally: Tally,
) -> tuple[list[Sample], float]:
    """Usuarios en paralelo con las peticiones de muestra en rueda hasta el tiempo o el tope."""
    samples: list[Sample] = []
    lock = threading.Lock()
    done = threading.Event()

    def run_user(number: int) -> None:
        local: list[Sample] = []
        headers = {"X-Client-Id": f"{prefix}-{number}"}
        turn = number
        with client_factory() as client:
            while time.monotonic() < deadline and not guard.stop.is_set():
                payload = payloads[turn % len(payloads)]
                turn += 1
                start = time.perf_counter()
                response = None
                try:
                    response = client.post(
                        f"{base}/api/ask", json=payload, headers=headers
                    )
                    code = _label(response)
                except httpx.HTTPError:
                    code = "network"
                local.append(((time.perf_counter() - start) * 1000, code))
                guard.on_reply(tally.add(response))
        with lock:
            samples.extend(local)

    def watch_spend() -> None:
        with client_factory() as client:
            while not done.wait(METRICS_POLL_SECONDS):
                if guard.source == "metrics":
                    before = guard.replies()
                    guard.update(read_cost_metric(client, base), before)

    started = time.monotonic()
    deadline = started + duration
    watcher = threading.Thread(target=watch_spend, daemon=True)
    watcher.start()
    with ThreadPoolExecutor(max_workers=users) as pool:
        list(pool.map(run_user, range(users)))
    elapsed = time.monotonic() - started
    done.set()
    watcher.join()
    return samples, elapsed


def summarize_real(
    samples: list[Sample],
    *,
    url: str,
    users: int,
    duration_seconds: float,
    started_at: str,
    finished_at: str,
    run: str,
    replies: int,
    blocked: int,
    rules: int,
    llm: int,
    cost: float,
    cost_source: str,
    cap: float,
    stopped_by_budget: bool,
) -> dict:
    summary = summarize(samples, url, users, duration_seconds, started_at)
    latencies = [latency for latency, _ in samples]
    requests = summary["requests"]
    summary.update(
        {
            "mode": "real",
            "run_id": run,
            "finished_at": finished_at,
            "p99_ms": round(percentile(latencies, 99), 1),
            "model_replies": replies,
            "blocked": blocked,
            "route_rules": rules,
            "route_llm": llm,
            "cost_usd": round(cost, 6),
            "cost_source": cost_source,
            "cost_per_request_usd": round(cost / requests, 7) if requests else 0.0,
            "cost_per_model_reply_usd": round(cost / replies, 7) if replies else 0.0,
            "spend_cap_usd": round(cap, 6),
            "stopped_by_budget": stopped_by_budget,
        }
    )
    return summary


def markdown_row_real(summary: dict) -> str:
    header = (
        "| Fecha | Usuarios | Duración (s) | Peticiones | RPS | p50 (ms) | p95 (ms) "
        "| p99 (ms) | Errores | Coste ($) | Coste por petición ($) |\n"
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n"
    )
    row = (
        f"| {summary['started_at'][:10]} | {summary['users']} | {summary['duration_seconds']} "
        f"| {summary['requests']} | {summary['rps']} | {summary['p50_ms']} "
        f"| {summary['p95_ms']} | {summary['p99_ms']} | {summary['errors']} "
        f"| {summary['cost_usd']} | {summary['cost_per_request_usd']} |"
    )
    return header + row


def _remaining_cap(
    ledger_path: Path, requested: float, needed: float
) -> tuple[float | None, dict | None, str | None]:
    """Tope de esta corrida: el pedido o lo que quede del total, el menor."""
    try:
        ledger = read_ledger(ledger_path)
    except LedgerError:
        return None, None, f"no se puede leer el registro de gasto {ledger_path}"
    remaining = round(SPEND_CEILING_USD - ledger_spent(ledger), 6)
    cap = min(requested, remaining)
    if cap < needed:
        message = (
            f"no queda tope de gasto: gastado {ledger_spent(ledger):.4f} $ de "
            f"{SPEND_CEILING_USD:.2f} $ y la corrida necesita al menos {needed:.4f} $"
        )
        return None, None, message
    return cap, ledger, None


def _write_output(path: str | None, summary: dict) -> None:
    if path:
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(summary, handle, indent=2, ensure_ascii=False)
            handle.write("\n")


def main_real(args: argparse.Namespace, factory: Callable[[], httpx.Client]) -> int:
    if not _is_local(args.url):
        return _fail("la URL debe tener el host localhost, 127.0.0.1 o ::1")
    if args.users < 1 or args.duration < 1:
        return _fail("--users y --duration deben ser al menos 1")
    if args.max_spend_usd is None or not (0 < args.max_spend_usd <= SPEND_CEILING_USD):
        return _fail(
            f"el modo real necesita --max-spend-usd mayor que 0 y de {SPEND_CEILING_USD:.2f} como mucho"
        )
    ledger_path = Path(args.ledger)
    needed = (args.users + 1) * WORST_CASE_REQUEST_USD
    cap, ledger, problem = _remaining_cap(ledger_path, args.max_spend_usd, needed)
    if problem:
        return _fail(problem)
    payloads = load_real_payloads()
    base = args.url.rstrip("/")
    start_moment = _now()
    run = run_id(start_moment)
    prefix = f"loadtest-{run}"

    with factory() as client:
        baseline = read_cost_metric(client, base)
        problem, checks = check_ready_real(client, base, payloads, f"{prefix}-check")
    guard = SpendGuard(cap, args.users, baseline)
    tally = Tally()
    for _, response in checks:
        guard.on_reply(tally.add(response))
    if problem:
        if checks:
            _record_spend(
                ledger_path, ledger, guard, factory, base, run, args.url, len(checks)
            )
        return _fail(problem)

    # Las peticiones de prueba son las primeras de la corrida: cuentan en latencias y coste.
    samples, elapsed = run_real_load(
        base, args.users, args.duration, factory, payloads, guard, prefix, tally
    )
    samples[:0] = [(ms, _label(response)) for ms, response in checks]
    stopped = guard.stop.is_set()
    cost = _record_spend(
        ledger_path, ledger, guard, factory, base, run, args.url, len(samples)
    )
    summary = summarize_real(
        samples,
        url=args.url,
        users=args.users,
        duration_seconds=round(elapsed, 1),
        started_at=_iso(start_moment),
        finished_at=_iso(_now()),
        run=run,
        replies=tally.replies,
        blocked=tally.blocked,
        rules=tally.rules,
        llm=tally.llm,
        cost=cost,
        cost_source=guard.source,
        cap=cap,
        stopped_by_budget=stopped,
    )
    print(markdown_row_real(summary))
    print(f"Códigos: {summary['status_codes']}")
    print(
        f"Rutas: reglas {summary['route_rules']}, modelo {summary['route_llm']}; "
        f"bloqueadas {summary['blocked']}"
    )
    print(
        f"Gasto: {summary['cost_usd']:.6f} $ ({summary['cost_source']}); "
        f"tope {cap:.4f} $; paró por el tope: {'sí' if stopped else 'no'}"
    )
    _write_output(args.output, summary)
    return 0 if meets_objective(summary, args.max_p95_ms, args.max_error_rate) else 1


def _record_spend(
    ledger_path: Path,
    ledger: dict,
    guard: SpendGuard,
    factory: Callable[[], httpx.Client],
    base: str,
    run: str,
    url: str,
    requests: int,
) -> float:
    """Última lectura de `/metrics` y anotación del gasto en el registro."""
    if guard.source == "metrics":
        with factory() as client:
            guard.update(read_cost_metric(client, base))
    cost = guard.spent()
    append_ledger(
        ledger_path,
        ledger,
        {
            "kind": "real",
            "id": run,
            "url": url,
            "requests": requests,
            "spent_usd": round(cost, 6),
            "cost_source": guard.source,
        },
    )
    return cost


def run_probe(
    client: httpx.Client, base: str, payloads: list[dict], asks: int, client_id: str
) -> dict:
    """Primer `/healthz` (frío si dormía), `/healthz` en caliente y `asks` peticiones en serie."""

    def timed(call: Callable[[], httpx.Response]) -> tuple[float, str, str | None]:
        start = time.perf_counter()
        try:
            response = call()
            code, model = _label(response), _model_of(response)
        except httpx.HTTPError:
            code, model = "network", None
        return round((time.perf_counter() - start) * 1000, 1), code, model

    first_ms, first_code, _ = timed(lambda: client.get(f"{base}/healthz"))
    warm = [
        timed(lambda: client.get(f"{base}/healthz")) for _ in range(PROBE_WARM_HEALTHZ)
    ]
    headers = {"X-Client-Id": client_id}
    ask_results = [
        timed(
            lambda index=index: client.post(
                f"{base}/api/ask",
                json=payloads[index % len(payloads)],
                headers=headers,
            )
        )
        for index in range(asks)
    ]
    warm_ms = [ms for ms, _, _ in warm]
    ask_ms = [ms for ms, _, _ in ask_results]
    return {
        "first_healthz_ms": first_ms,
        "first_healthz_code": first_code,
        "warm_healthz_ms": warm_ms,
        "warm_healthz_p50_ms": round(percentile(warm_ms, 50), 1),
        "asks": asks,
        "ask_ms": ask_ms,
        "ask_p50_ms": round(percentile(ask_ms, 50), 1),
        "ask_max_ms": max(ask_ms) if ask_ms else 0.0,
        "ask_codes": dict(sorted(Counter(code for _, code, _ in ask_results).items())),
        "model_replies": sum(1 for _, _, model in ask_results if model),
        "models": sorted({model for _, _, model in ask_results if model}),
    }


def main_probe(args: argparse.Namespace, factory: Callable[[], httpx.Client]) -> int:
    if not 0 <= args.asks <= PROBE_MAX_ASKS:
        return _fail(f"--asks debe estar entre 0 y {PROBE_MAX_ASKS}")
    ledger_path = Path(args.ledger)
    ledger = None
    if args.asks:
        _, ledger, problem = _remaining_cap(
            ledger_path, SPEND_CEILING_USD, args.asks * WORST_CASE_REQUEST_USD
        )
        if problem:
            return _fail(problem)
    base = args.url.rstrip("/")
    start_moment = _now()
    run = run_id(start_moment)
    with factory() as client:
        result = run_probe(
            client, base, load_real_payloads(), args.asks, f"loadtest-probe-{run}"
        )
    estimate = result["model_replies"] * WORST_CASE_REQUEST_USD
    summary = {
        "mode": "probe",
        "url": args.url,
        "run_id": run,
        "started_at": _iso(start_moment),
        "finished_at": _iso(_now()),
        **result,
        "estimated_cost_usd": round(estimate, 6),
    }
    if ledger is not None:
        append_ledger(
            ledger_path,
            ledger,
            {
                "kind": "probe",
                "id": run,
                "url": args.url,
                "requests": args.asks,
                "spent_usd": round(estimate, 6),
                "cost_source": "estimate",
            },
        )
    print(
        f"Primer /healthz: {result['first_healthz_ms']} ms ({result['first_healthz_code']}); "
        f"en caliente p50 {result['warm_healthz_p50_ms']} ms"
    )
    print(
        f"/api/ask: {result['ask_ms']} ms; códigos {result['ask_codes']}; "
        f"gasto estimado {estimate:.4f} $"
    )
    _write_output(args.output, summary)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Prueba de carga de POST /api/ask")
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--users", type=int, default=10)
    parser.add_argument("--duration", type=int, default=60, help="segundos")
    parser.add_argument("--output", help="ruta del JSON con el resumen")
    parser.add_argument("--max-p95-ms", type=float, default=None)
    parser.add_argument("--max-error-rate", type=float, default=0.0)
    parser.add_argument(
        "--model",
        choices=("fake", "real"),
        default="fake",
        help="fake: modelo simulado; real: Claude Haiku de la API local, con tope de gasto",
    )
    parser.add_argument(
        "--max-spend-usd",
        type=float,
        default=None,
        help=f"tope de gasto de la corrida real (como mucho {SPEND_CEILING_USD})",
    )
    parser.add_argument(
        "--ledger",
        default=str(DEFAULT_LEDGER),
        help="registro del gasto de todas las corridas reales y sondas",
    )
    parser.add_argument(
        "--probe",
        action="store_true",
        help="mide una API remota: arranque en frío, /healthz y --asks peticiones",
    )
    parser.add_argument(
        "--asks",
        type=int,
        default=5,
        help=f"peticiones de la sonda (como mucho {PROBE_MAX_ASKS})",
    )
    return parser


def main(
    argv: list[str] | None = None,
    client_factory: Callable[[], httpx.Client] | None = None,
) -> int:
    args = build_parser().parse_args(argv)
    if args.probe:
        factory = client_factory or (lambda: httpx.Client(timeout=PROBE_TIMEOUT))
        return main_probe(args, factory)
    factory = client_factory or (lambda: httpx.Client(timeout=REQUEST_TIMEOUT))
    if args.model == "real":
        if args.max_p95_ms is None:
            args.max_p95_ms = REAL_MAX_P95_MS
        return main_real(args, factory)
    if args.max_p95_ms is None:
        args.max_p95_ms = 2000.0
    if not _is_local(args.url):
        return _fail("la URL debe tener el host localhost, 127.0.0.1 o ::1")
    if args.users < 1 or args.duration < 1:
        return _fail("--users y --duration deben ser al menos 1")
    base = args.url.rstrip("/")

    with factory() as client:
        problem = check_ready(client, base)
    if problem:
        return _fail(problem)

    started_at = datetime.now(UTC).isoformat(timespec="seconds")
    samples, elapsed = run_load(base, args.users, args.duration, factory)
    summary = summarize(samples, args.url, args.users, round(elapsed, 1), started_at)
    print(markdown_row(summary))
    print(f"Códigos: {summary['status_codes']}")
    _write_output(args.output, summary)
    return 0 if meets_objective(summary, args.max_p95_ms, args.max_error_rate) else 1


if __name__ == "__main__":
    sys.exit(main())
