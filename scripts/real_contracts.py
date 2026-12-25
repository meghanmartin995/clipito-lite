"""Corrida con contratos reales: la lanza entera y apunta el resultado en el commit de GitHub.

    python scripts/real_contracts.py --docs ../clipito-contracts

Construye la web de este commit, arranca una API local con el modelo real (la clave sale de `.env`),
pasa cada documento de `manifest.json` por los cinco navegadores de `e2e/real/real.config.js` y lo
para todo al acabar. Chromium va primero: las respuestas de la IA sobre los huecos se guardan en
`answers/` y los otros cuatro navegadores, y las corridas siguientes, las reutilizan mientras no
cambie `api/ask` o `api/guards` (`--fresh` las pide de nuevo). Si están todos los documentos y todos los navegadores, deja en el commit el
estado `real-contracts`, que `scripts/publish.py` exige antes de publicar un cambio en rellenar,
firmar o enviar. Con `--only` o `--project` es una corrida parcial y no apunta nada.

Gasta IA: el presupuesto de la corrida es BUDGET_USD y al acabar dice cuánto ha gastado. Los
documentos son de terceros: ni ellos ni las capturas van al repositorio.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from collections.abc import Sequence
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
REPO = "meghanmartin995/clipito-lite"
CONTEXT = "real-contracts"
PROJECTS = ("chromium", "firefox", "webkit", "mobile", "iphone")
API_PORT = 8031
WEB_PORT = 4831
BUDGET_USD = "3"
# El código de la API que decide qué se pregunta a la IA y qué se devuelve.
ASKER = ("api/ask", "api/guards")
# Lo que se prueba tiene que ser lo que hay en el commit.
CODE = ("web", "api", "shared", "e2e", "scripts")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()


def key_from_env(path: Path) -> str:
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("ANTHROPIC_API_KEY="):
            return line.split("=", 1)[1].strip().strip("\"'")
    return ""


def api_environment(key: str) -> dict[str, str]:
    """Solo lo que la API necesita: sin Langfuse, Sentry ni base de datos, y con límites altos."""
    many = "100000"
    return {
        "PATH": os.environ.get("PATH", ""),
        "HOME": os.environ.get("HOME", ""),
        "ANTHROPIC_API_KEY": key,
        "ALLOWED_ORIGINS": f"http://localhost:{WEB_PORT}",
        "ASK_MONTHLY_BUDGET_USD": BUDGET_USD,
        **{name: many for name in (
            "ASK_LIMIT_PER_CLIENT", "ASK_LIMIT_PER_IP", "ASK_LIMIT_APP", "ASK_QUESTION_LIMIT",
            "ASK_OWN_KEY_LIMIT", "SIGN_LIMIT_PER_CLIENT", "CONVERT_LIMIT_PER_IP",
        )},
    }


def asker() -> str:
    """Cambia cuando cambia ese código, también sin commit."""
    code = [git("rev-parse", f"HEAD:{path}") for path in ASKER]
    return hashlib.sha256("\n".join([*code, git("diff", "HEAD", "--", *ASKER)]).encode()).hexdigest()


def summary(reports: Sequence[dict]) -> tuple[int, int]:
    """Cuántas pruebas pasaron a la primera y cuántas no (fallidas, saltadas o repetidas)."""
    stats = [report.get("stats", {}) for report in reports]
    return (
        sum(s.get("expected", 0) for s in stats),
        sum(s.get(k, 0) for s in stats for k in ("unexpected", "flaky", "skipped")),
    )


def verdict(passed: int, others: int, documents: int, projects: int = len(PROJECTS)) -> tuple[str, str]:
    total = documents * projects
    good = total > 0 and passed == total and others == 0
    return ("success" if good else "failure", f"{passed} of {total}: {documents} documents, {projects} browsers")


def wait_for(url: str, process: subprocess.Popen, seconds: float = 60.0) -> None:
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if process.poll() is not None:
            raise SystemExit(f"{url}: el proceso terminó con {process.returncode}")
        try:
            if httpx.get(url, timeout=2.0).status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.5)
    raise SystemExit(f"{url} no responde")


def spent(api: str) -> str:
    try:
        text = httpx.get(f"{api}/metrics", timeout=10.0).text
    except httpx.HTTPError:
        return "desconocido"
    amounts = re.findall(r"^ask_cost_dollars_total(?:\{[^}]*\})? (\S+)", text, re.MULTILINE)
    return f"{sum(float(a) for a in amounts):.2f} $" if amounts else "desconocido"


def post(sha: str, state: str, description: str) -> None:
    subprocess.run(
        ["gh", "api", f"repos/{REPO}/statuses/{sha}", "-f", f"state={state}", "-f", f"context={CONTEXT}",
         "-f", f"description={description}", "--silent"],
        check=True,
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--docs", type=Path, default=ROOT.parent / "clipito-contracts", help="carpeta con manifest.json")
    parser.add_argument("--only", help="nombres de documentos, separados por comas (corrida parcial)")
    parser.add_argument("--project", action="append", choices=PROJECTS, help="solo este navegador (corrida parcial)")
    parser.add_argument("--workers", type=int, default=5)
    parser.add_argument("--fresh", action="store_true", help="vuelve a pedir a la IA las respuestas guardadas")
    args = parser.parse_args(argv)

    manifest = args.docs.resolve() / "manifest.json"
    documents = len(json.loads(manifest.read_text(encoding="utf-8")))
    partial = bool(args.only or args.project)
    sha = git("rev-parse", "HEAD")
    if not partial:
        if git("status", "--porcelain", "--", *CODE):
            raise SystemExit("Hay cambios sin commit: la corrida completa prueba un commit.")
        if not git("branch", "-r", "--contains", sha):
            raise SystemExit("Este commit no está en GitHub: haz push antes.")
    key = key_from_env(ROOT / ".env")
    if not key:
        raise SystemExit("Falta ANTHROPIC_API_KEY en .env")

    out = manifest.parent / "runs" / f"{time.strftime('%Y%m%d-%H%M')}-{sha[:7]}"
    out.mkdir(parents=True)
    api, web = f"http://localhost:{API_PORT}", f"http://localhost:{WEB_PORT}"
    started: list[subprocess.Popen] = []
    reports: list[dict] = []
    with tempfile.TemporaryDirectory() as dist, open(out / "api.log", "w") as api_log, open(out / "web.log", "w") as web_log:
        try:
            subprocess.run(
                ["npm", "run", "build", "--silent", "--", "--outDir", dist, "--emptyOutDir"],
                cwd=ROOT / "web", check=True, stdout=web_log, stderr=web_log,
                env={**os.environ, "VITE_API_URL": api, "VITE_SENTRY_DSN": ""},
            )
            started.append(subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "api.main:app", "--port", str(API_PORT)],
                cwd=ROOT, env=api_environment(key), stdout=api_log, stderr=api_log,
            ))
            wait_for(f"{api}/healthz", started[-1])
            started.append(subprocess.Popen(
                [sys.executable, "-I", "-m", "http.server", str(WEB_PORT), "--bind", "127.0.0.1", "-d", dist],
                stdout=web_log, stderr=web_log,
            ))
            wait_for(f"{web}/app/", started[-1])
            projects = args.project or PROJECTS
            answers = out / "answers" if args.fresh else manifest.parent / "answers"
            for turn, names in enumerate([projects[:1], projects[1:]]):
                if not names:
                    continue
                report = out / f"report-{turn}.json"
                subprocess.run(
                    ["npx", "playwright", "test", "-c", "real/real.config.js", *(f"--project={name}" for name in names)],
                    cwd=ROOT / "e2e", check=False, env={
                        **os.environ, "QA_DOCS": str(manifest), "QA_OUT": str(out), "QA_WORKERS": str(args.workers),
                        "QA_ANSWERS": str(answers), "QA_ASKER": asker(), "QA_REPORT": str(report),
                        "APP_ORIGIN": web, "QA_TURN": str(turn), **({"QA_ONLY": args.only} if args.only else {}),
                    },
                )
                reports.append(json.loads(report.read_text(encoding="utf-8")) if report.exists() else {})
            print(f"IA gastada: {spent(api)}")
        finally:
            for process in reversed(started):
                process.terminate()
                process.wait(timeout=15)

    passed, others = summary(reports)
    print(f"Capturas e informes: {out}")
    if partial:
        print(f"Corrida parcial: {passed} bien, {others} no. No se apunta en GitHub.")
        return 0 if passed and not others else 1
    state, description = verdict(passed, others, documents)
    post(sha, state, description)
    print(f"{CONTEXT} en {sha[:7]}: {state}, {description}")
    return 0 if state == "success" else 1


if __name__ == "__main__":
    sys.exit(main())
