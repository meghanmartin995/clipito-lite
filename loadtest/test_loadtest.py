"""Tests de `loadtest/run.py` con la API como doble (`httpx.MockTransport`), sin red."""

from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import run as loadtest

REQUIRED = {
    "url",
    "users",
    "duration_seconds",
    "started_at",
    "requests",
    "errors",
    "error_rate",
    "rps",
    "p50_ms",
    "p95_ms",
    "status_codes",
}
FAKE = {"tool_calls": loadtest.FAKE_TOOL_CALLS}


def factory(handler):
    return lambda: httpx.Client(transport=httpx.MockTransport(handler))


def ok_handler(request):
    if request.url.path == "/healthz":
        return httpx.Response(200, json={"status": "ok"})
    return httpx.Response(200, json=FAKE)


def test_percentile():
    assert loadtest.percentile([], 95) == 0.0
    assert loadtest.percentile([5.0], 50) == 5.0
    values = [float(n) for n in range(1, 101)]
    assert loadtest.percentile(values, 50) == 50.0
    assert loadtest.percentile(values, 95) == 95.0


def test_run_writes_the_summary_and_meets_the_objective(tmp_path, capsys):
    out = tmp_path / "r.json"
    code = loadtest.main(
        ["--users", "2", "--duration", "1", "--output", str(out)], factory(ok_handler)
    )
    assert code == 0
    data = json.loads(out.read_text())
    assert set(data) == REQUIRED
    assert data["requests"] > 0 and data["errors"] == 0 and data["error_rate"] == 0
    assert data["status_codes"] == {"200": data["requests"]}
    assert data["p50_ms"] <= data["p95_ms"] and data["rps"] > 0
    assert capsys.readouterr().out.count("|") > 8


def test_run_exits_1_when_the_objective_fails(tmp_path, capsys):
    calls = {"n": 0}

    def handler(request):
        if request.url.path == "/healthz":
            return httpx.Response(200)
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(200, json=FAKE)
        return httpx.Response(500)

    out = tmp_path / "r.json"
    code = loadtest.main(
        ["--users", "1", "--duration", "1", "--output", str(out)], factory(handler)
    )
    assert code == 1
    data = json.loads(out.read_text())
    assert data["errors"] > 0 and data["status_codes"]["500"] == data["errors"]
    assert "500" in capsys.readouterr().out


def test_network_error_counts_as_error(tmp_path):
    state = {"n": 0}

    def handler(request):
        if request.url.path == "/healthz":
            return httpx.Response(200)
        state["n"] += 1
        if state["n"] > 1:
            raise httpx.ConnectError("caída", request=request)
        return httpx.Response(200, json=FAKE)

    out = tmp_path / "r.json"
    code = loadtest.main(
        ["--users", "1", "--duration", "1", "--output", str(out)], factory(handler)
    )
    data = json.loads(out.read_text())
    assert code == 1
    assert data["status_codes"]["network"] == data["errors"] > 0


def test_p95_over_limit_exits_1():
    summary = {"requests": 10, "error_rate": 0.0, "p95_ms": 2500.0}
    assert not loadtest.meets_objective(summary, 2000, 0.0)
    assert loadtest.meets_objective(summary, 3000, 0.0)


@pytest.mark.parametrize(
    "url",
    ["http://example.com", "https://clipito.onrender.com", "http://10.0.0.1:8000"],
)
def test_remote_url_is_refused_without_requests(url):
    def handler(request):
        raise AssertionError("no debe enviar peticiones")

    assert loadtest.main(["--url", url], factory(handler)) == 2


@pytest.mark.parametrize(
    "url", ["http://localhost:8000", "http://127.0.0.1:8000", "http://[::1]:8000"]
)
def test_local_hosts_are_accepted(url):
    assert loadtest._is_local(url)


@pytest.mark.parametrize(
    "args", [["--users", "0"], ["--duration", "0"], ["--users", "-1"]]
)
def test_invalid_users_or_duration_exit_2(args):
    def handler(request):
        raise AssertionError("no debe enviar peticiones")

    assert loadtest.main(args, factory(handler)) == 2


@pytest.mark.parametrize(
    ("health", "ask", "cause"),
    [
        (503, None, "healthz"),
        (200, httpx.Response(429), "ASK_LIMIT_PER_CLIENT"),
        (200, httpx.Response(200, json={"tool_calls": []}), "ASK_MODEL=fake"),
    ],
)
def test_api_not_ready_exits_2(health, ask, cause, capsys):
    posts = []

    def handler(request):
        if request.url.path == "/healthz":
            return httpx.Response(health)
        posts.append(request)
        return ask

    assert loadtest.main(["--users", "1", "--duration", "1"], factory(handler)) == 2
    assert cause in capsys.readouterr().err
    assert len(posts) <= 1


def test_compose_runs_only_the_fake_api_without_keys():
    raw = (ROOT / "loadtest" / "compose.yml").read_text(encoding="utf-8")
    text = "\n".join(
        line for line in raw.splitlines() if not line.lstrip().startswith("#")
    )
    assert "ASK_MODEL: fake" in text
    for name in ("ASK_LIMIT_PER_CLIENT", "ASK_LIMIT_PER_IP", "ASK_LIMIT_APP"):
        assert f'{name}: "1000000"' in text
    assert "OLLAMA_URL: http://127.0.0.1:1" in text
    for forbidden in ("env_file", "ANTHROPIC", "LANGFUSE"):
        assert forbidden not in text
    assert "ollama:" not in text and "gotenberg:" not in text


def test_a_saved_run_has_every_key():
    runs = sorted((ROOT / "loadtest" / "results").glob("*.json"))
    assert runs
    for run_file in runs:
        data = json.loads(run_file.read_text())
        assert REQUIRED <= set(data)
        assert data["users"] == 10 and data["duration_seconds"] >= 59


def test_requirements_match_the_api_pins():
    def pins(path):
        return dict(
            line.strip().split("==")
            for line in (ROOT / path).read_text().splitlines()
            if "==" in line
        )

    load = pins("loadtest/requirements.txt")
    assert load["httpx"] == pins("api/requirements.txt")["httpx"]
    assert load["pytest"] == pins("api/requirements-dev.txt")["pytest"]


def test_runner_imports_stdlib_and_httpx_only():
    tree = ast.parse((ROOT / "loadtest" / "run.py").read_text())
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom) and node.level == 0:
            names.add((node.module or "").split(".")[0])
    assert not names & {"api", "evals", "scripts"}
    assert names - {"httpx"} <= set(sys.stdlib_module_names) | {"__future__"}
