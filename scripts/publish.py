"""Decide si la web se publica y comprueba lo publicado. Lo usa el job `publish` de `ci.yml`.

    python scripts/publish.py plan
    python scripts/publish.py check --site

`plan` compara el commit de `<web>/version.json` con HEAD. Si no ha cambiado nada de lo que
construye la web, no se publica (cada publicación gasta créditos de Netlify). Si ha cambiado el
código de rellenar, firmar o enviar, exige que la corrida con contratos reales
(`scripts/real_contracts.py`) haya pasado con ese mismo código. Sale con 1 si falta.

`check` espera a que la API sirva el código de HEAD y, con `--site`, a que la web también.
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import time
from collections.abc import Callable, Sequence

import httpx

WEB = "https://lite.clipito.app"
API = "https://clipito-lite-api.onrender.com"
REPO = "meghanmartin995/clipito-lite"
CONTEXT = "real-contracts"
# Commits hacia atrás en los que se busca una corrida con el mismo código.
LOOK_BACK = 50

_NO_TESTS = (":(exclude,glob)**/*.test.js", ":(exclude,glob)**/__fixtures__/**", ":(exclude,glob)**/tests/**")
WEB_PATHS = ("web", "shared", "netlify.toml", ":(exclude)web/Dockerfile", *_NO_TESTS)
API_PATHS = ("api", "shared", *_NO_TESTS)
CONTRACT_PATHS = (
    *(f"web/src/{part}" for part in ("ask", "fill", "ocr", "pdf", "prototype", "send", "sign")),
    "web/package-lock.json",
    "shared",
    *_NO_TESTS,
)

_COMMIT = re.compile(r"[0-9a-f]{40}")


class Refused(Exception):
    """La publicación no puede seguir; el mensaje dice por qué."""


def git(*args: str, cwd: str | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=False)


class Repo:
    def __init__(self, path: str | None = None) -> None:
        self.path = path

    def head(self) -> str:
        return git("rev-parse", "HEAD", cwd=self.path).stdout.strip()

    def knows(self, commit: str) -> bool:
        return git("cat-file", "-e", f"{commit}^{{commit}}", cwd=self.path).returncode == 0

    def changed(self, old: str, new: str, paths: Sequence[str]) -> bool:
        code = git("diff", "--quiet", old, new, "--", *paths, cwd=self.path).returncode
        if code not in (0, 1):
            raise Refused(f"git no puede comparar {old[:7]} con {new[:7]}")
        return code == 1

    def contains(self, newer: str, older: str) -> bool:
        return git("merge-base", "--is-ancestor", older, newer, cwd=self.path).returncode == 0

    def before(self, commit: str) -> list[str]:
        return git("rev-list", f"--max-count={LOOK_BACK}", commit, cwd=self.path).stdout.split()


def live_commit(client: httpx.Client, web: str) -> str | None:
    """El commit de la web publicada, o None si aún no lo dice."""
    response = client.get(f"{web}/version.json", headers={"Cache-Control": "no-cache"}, timeout=30.0)
    if response.status_code == 404:
        return None
    response.raise_for_status()
    try:
        commit = str(response.json().get("commit", ""))
    except ValueError:
        return None
    return commit if _COMMIT.fullmatch(commit) else None


def contracts_passed(client: httpx.Client, repo: Repo, head: str, name: str = REPO) -> str | None:
    """El commit cuya corrida con contratos reales vale para HEAD: pasó y tiene el mismo código."""
    token = os.environ.get("GITHUB_TOKEN", "")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    for commit in repo.before(head):
        if repo.changed(commit, head, CONTRACT_PATHS):
            continue
        response = client.get(f"https://api.github.com/repos/{name}/commits/{commit}/status", headers=headers, timeout=30.0)
        response.raise_for_status()
        states = {s["context"]: s["state"] for s in response.json().get("statuses", [])}
        if CONTEXT in states:
            # La corrida más reciente con este código manda: si falló, no vale una anterior.
            return commit if states[CONTEXT] == "success" else None
    return None


def plan(client: httpx.Client, repo: Repo, web: str = WEB) -> tuple[bool, str]:
    head = repo.head()
    live = live_commit(client, web)
    known = live is not None and repo.knows(live)
    if known and live != head and repo.contains(live, head):
        return False, f"la web publicada ({live[:7]}) es más nueva que {head[:7]}"
    if known and not repo.changed(live, head, WEB_PATHS):
        return False, f"la web no ha cambiado desde la publicada ({live[:7]})"
    if not known or repo.changed(live, head, CONTRACT_PATHS):
        passed = contracts_passed(client, repo, head)
        if passed is None:
            raise Refused(
                "ha cambiado rellenar, firmar o enviar y la corrida con contratos reales no ha pasado "
                "con este código: python scripts/real_contracts.py"
            )
        return True, f"contratos reales pasados en {passed[:7]}"
    return True, "no cambia rellenar, firmar ni enviar"


def _until(probe: Callable[[], str | None], seconds: float, sleep: Callable[[float], None], step: float = 10.0) -> str | None:
    """Repite `probe` hasta que devuelve None (bien) o se acaba el tiempo; devuelve el último motivo."""
    waited = 0.0
    while True:
        try:
            why = probe()
        except (httpx.HTTPError, ValueError) as error:
            why = f"sin respuesta ({type(error).__name__})"
        if why is None or waited >= seconds:
            return why
        sleep(step)
        waited += step


def check(
    client: httpx.Client,
    repo: Repo,
    site: bool,
    web: str = WEB,
    api: str = API,
    seconds: float = 300.0,
    sleep: Callable[[float], None] = time.sleep,
) -> list[str]:
    """Lo que no sirve el código de HEAD, con el motivo; vacío si todo está bien."""
    head = repo.head()

    def web_is_new() -> str | None:
        live = live_commit(client, web)
        if live != head:
            return f"la web sirve {live[:7] if live else 'una versión sin commit'}, no {head[:7]}"
        page = client.get(f"{web}/app/", timeout=30.0)
        if page.status_code != 200:
            return f"/app/ responde {page.status_code}"
        if "content-security-policy" not in page.headers:
            return "/app/ llega sin las cabeceras de netlify.toml"
        return None

    def api_is_new() -> str | None:
        response = client.get(f"{api}/healthz/details", timeout=120.0)
        commit = str(response.json().get("commit", "")) if response.status_code == 200 else ""
        if not _COMMIT.fullmatch(commit):
            return f"la API no dice su commit ({response.status_code})"
        if not repo.knows(commit):
            return f"la API sirve un commit que no está aquí ({commit[:7]})"
        if repo.contains(commit, head) or not repo.changed(commit, head, API_PATHS):
            return None
        return f"la API sirve {commit[:7]}, con otro código que {head[:7]}"

    probes = [web_is_new, api_is_new] if site else [api_is_new]
    return [why for why in (_until(probe, seconds, sleep) for probe in probes) if why]


def _write(name: str, line: str) -> None:
    path = os.environ.get(name)
    if path:
        with open(path, "a", encoding="utf-8") as file:
            file.write(line + "\n")


def main(argv: Sequence[str] | None = None, make_client: Callable[[], httpx.Client] = httpx.Client) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=("plan", "check"))
    parser.add_argument("--site", action="store_true", help="check: la web se acaba de publicar")
    args = parser.parse_args(argv)
    with make_client() as client:
        if args.step == "plan":
            try:
                publish, why = plan(client, Repo())
            except Refused as error:
                print(f"::error::No se publica: {error}")
                return 1
            line = f"{'Se publica' if publish else 'No se publica'}: {why}"
            print(line)
            _write("GITHUB_OUTPUT", f"publish={'true' if publish else 'false'}")
            _write("GITHUB_STEP_SUMMARY", line)
            return 0
        problems = check(client, Repo(), args.site)
    for problem in problems:
        print(f"::error::{problem}")
    if not problems:
        line = "La web y la API sirven este código" if args.site else "La API sirve este código"
        print(line)
        _write("GITHUB_STEP_SUMMARY", line)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
