"""Comprueba la API desplegada: `/healthz`, la base, el conversor y la IA.

Uso, desde la raíz y con el entorno de `scripts/`:

    python scripts/prod_check.py
    python scripts/prod_check.py --api https://otra-api.onrender.com --no-ai

Escribe una tabla con cada comprobación y sale con 1 si alguna falla. No lee secretos.
- `/healthz`: espera hasta 120 segundos, lo que tarda Render en despertar la API.
- La base: `/healthz/details` tiene que decir `database: ok`.
- El conversor: su `/health` público responde 200 y la API convierte un texto corto a PDF.
  Despierta el conversor (unos 16 minutos de las horas gratis) y cuenta como una de las
  20 conversiones del día de esta IP.
- La IA: una pregunta corta a `/api/ask` que va al modelo (unos 0,0005 $ del presupuesto del
  mes, con su traza en Langfuse). Se salta si la API dice que el presupuesto está agotado o si
  esta IP ya gastó sus peticiones del día.
"""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass

import httpx

DEFAULT_API = "https://clipito-lite-api.onrender.com"
DEFAULT_CONVERTER = "https://clipito-lite-gotenberg.onrender.com"
CLIENT_ID = "prod-check"
WAKE_SECONDS = 120.0
# Una pregunta va siempre al modelo: la ruta de reglas solo atiende órdenes sin «?».
AI_REQUEST = {
    "request": "¿Qué dice este documento?",
    "page_text": "Contrato de prueba. Firma: ________",
    "page_count": 1,
}
SAMPLE_TEXT = b"Comprobacion de produccion de Clipito Lite.\n"


@dataclass(frozen=True)
class Check:
    name: str
    # True bien, False falla, None no se comprobó.
    ok: bool | None
    detail: str


def _get(client: httpx.Client, url: str, timeout: float = 30.0) -> httpx.Response:
    return client.get(url, timeout=timeout)


def check_health(client: httpx.Client, api: str) -> Check:
    try:
        response = _get(client, f"{api}/healthz", WAKE_SECONDS)
    except httpx.HTTPError as error:
        return Check("/healthz", False, f"sin respuesta ({type(error).__name__})")
    ok = response.status_code == 200 and response.json().get("status") == "ok"
    return Check("/healthz", ok, str(response.status_code))


def read_details(client: httpx.Client, api: str) -> tuple[Check, dict]:
    try:
        response = _get(client, f"{api}/healthz/details")
        details = response.json() if response.status_code == 200 else {}
    except (httpx.HTTPError, ValueError) as error:
        return Check("Base de datos", False, f"sin detalle ({type(error).__name__})"), {}
    if not details:
        return Check("Base de datos", False, f"/healthz/details {response.status_code}"), {}
    database = details.get("database", "")
    counters = details.get("counters", "")
    return Check("Base de datos", database == "ok", f"{database}, contadores en {counters}"), details


def check_converter(client: httpx.Client, api: str, converter: str) -> list[Check]:
    checks = []
    try:
        health = _get(client, f"{converter}/health", WAKE_SECONDS)
        checks.append(Check("Conversor /health", health.status_code == 200, str(health.status_code)))
    except httpx.HTTPError as error:
        checks.append(Check("Conversor /health", False, f"sin respuesta ({type(error).__name__})"))
        return checks
    try:
        response = client.post(
            f"{api}/api/convert",
            headers={"X-Client-Id": CLIENT_ID},
            files={"file": ("comprobacion.txt", SAMPLE_TEXT, "text/plain")},
            timeout=WAKE_SECONDS,
        )
    except httpx.HTTPError as error:
        checks.append(Check("Conversión por la API", False, f"sin respuesta ({type(error).__name__})"))
        return checks
    if response.status_code == 429:
        checks.append(Check("Conversión por la API", None, "límite del día de esta IP"))
    else:
        ok = response.status_code == 200 and response.content.startswith(b"%PDF")
        checks.append(Check("Conversión por la API", ok, str(response.status_code)))
    return checks


def check_ai(client: httpx.Client, api: str, details: dict) -> Check:
    status = details.get("ai", "")
    if status == "budget_exhausted":
        return Check("IA", None, "presupuesto del mes agotado: no se llama")
    if status != "ok":
        return Check("IA", False, f"ai: {status or 'sin detalle'}")
    try:
        response = client.post(
            f"{api}/api/ask",
            headers={"X-Client-Id": CLIENT_ID},
            json=AI_REQUEST,
            timeout=60.0,
        )
    except httpx.HTTPError as error:
        return Check("IA", False, f"sin respuesta ({type(error).__name__})")
    if response.status_code == 429:
        return Check("IA", None, f"429 {response.json().get('error', '')}".strip())
    if response.status_code != 200:
        return Check("IA", False, str(response.status_code))
    body = response.json()
    ok = body.get("route") == "llm" and bool(body.get("model")) and not body.get("blocked")
    return Check("IA", ok, f"200, {body.get('model') or 'sin modelo'}")


def run(
    client: httpx.Client,
    api: str = DEFAULT_API,
    converter: str = DEFAULT_CONVERTER,
    ai: bool = True,
    convert: bool = True,
) -> list[Check]:
    api, converter = api.rstrip("/"), converter.rstrip("/")
    checks = [check_health(client, api)]
    database, details = read_details(client, api)
    checks.append(database)
    if convert:
        checks.extend(check_converter(client, api, converter))
    else:
        checks.append(Check("Conversor", None, "--no-convert"))
    checks.append(check_ai(client, api, details) if ai else Check("IA", None, "--no-ai"))
    return checks


def table(checks: Sequence[Check]) -> str:
    words = {True: "bien", False: "falla", None: "sin comprobar"}
    lines = ["| Comprobación | Estado | Detalle |", "| --- | --- | --- |"]
    lines += [f"| {c.name} | {words[c.ok]} | {c.detail} |" for c in checks]
    return "\n".join(lines) + "\n"


def main(
    argv: Sequence[str] | None = None,
    make_client: Callable[[], httpx.Client] = httpx.Client,
) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--api", default=os.environ.get("API_URL") or DEFAULT_API)
    parser.add_argument("--converter", default=os.environ.get("CONVERTER_URL") or DEFAULT_CONVERTER)
    parser.add_argument("--no-ai", action="store_true", help="no llama a la IA")
    parser.add_argument("--no-convert", action="store_true", help="no despierta el conversor")
    args = parser.parse_args(argv)
    with make_client() as client:
        checks = run(client, args.api, args.converter, ai=not args.no_ai, convert=not args.no_convert)
    report = table(checks)
    print(report)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as file:
            file.write(f"## Comprobación de producción\n\n{report}")
    return 1 if any(c.ok is False for c in checks) else 0


if __name__ == "__main__":
    sys.exit(main())
