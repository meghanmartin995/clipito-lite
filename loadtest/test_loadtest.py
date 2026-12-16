"""Tests de `loadtest/run.py` con la API como doble (`httpx.MockTransport`), sin red."""

from __future__ import annotations

import ast
import json
import re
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


def _simulated_runs():
    return sorted(
        path
        for path in (ROOT / "loadtest" / "results").glob("*.json")
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}\.json", path.name)
    )


def test_a_saved_run_has_every_key():
    runs = _simulated_runs()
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


# --- Modo real y sonda (issue 104) --------------------------------------------------------

REAL_KEYS = REQUIRED | {
    "mode",
    "run_id",
    "finished_at",
    "p99_ms",
    "model_replies",
    "blocked",
    "cost_usd",
    "cost_source",
    "cost_per_request_usd",
    "cost_per_model_reply_usd",
    "spend_cap_usd",
    "stopped_by_budget",
}
# Desde la issue 159 el resumen cuenta también la ruta de cada respuesta; las corridas
# guardadas antes no la llevan.
ROUTE_KEYS = {"route_rules", "route_llm"}
CLAUDE = {
    "blocked": False,
    "tool_calls": [],
    "model": "claude-haiku-5-5",
    "route": "llm",
}
RULES = {
    "blocked": False,
    "tool_calls": [{"name": "fill", "input": {}}],
    "route": "rules",
}


class FakeApi:
    """API local de mentira: cada respuesta de Claude suma `per_reply` a `/metrics`."""

    def __init__(self, per_reply=0.001, metrics_status=200, answers=None):
        self.per_reply = per_reply
        self.metrics_status = metrics_status
        self.answers = answers or (lambda n: httpx.Response(200, json=CLAUDE))
        self.cost = 0.0
        self.asks = 0
        self.client_ids = []

    def __call__(self, request):
        if request.url.path == "/healthz":
            return httpx.Response(200, json={"status": "ok"})
        if request.url.path == "/metrics":
            if self.metrics_status != 200:
                return httpx.Response(self.metrics_status)
            return httpx.Response(
                200, text=f"# HELP x\nask_cost_dollars_total {self.cost}\n"
            )
        self.asks += 1
        self.client_ids.append(request.headers["X-Client-Id"])
        response = self.answers(self.asks)
        if response.status_code == 200 and json.loads(response.content).get("model"):
            self.cost += self.per_reply
        return response


def real_args(tmp_path, *extra):
    return [
        "--model",
        "real",
        "--ledger",
        str(tmp_path / "ledger.json"),
        "--output",
        str(tmp_path / "r.json"),
        *extra,
    ]


def test_real_run_stops_at_the_spend_cap(tmp_path, capsys):
    api = FakeApi(per_reply=0.001)
    started = loadtest.time.monotonic()
    code = loadtest.main(
        real_args(
            tmp_path, "--users", "2", "--duration", "20", "--max-spend-usd", "0.02"
        ),
        factory(api),
    )
    assert loadtest.time.monotonic() - started < 15
    data = json.loads((tmp_path / "r.json").read_text())
    ledger = json.loads((tmp_path / "ledger.json").read_text())
    assert code == 0
    assert data["stopped_by_budget"] is True
    assert api.cost <= 0.02
    assert data["cost_usd"] <= data["spend_cap_usd"] == 0.02
    assert data["cost_source"] == "metrics"
    assert data["cost_usd"] == pytest.approx(api.cost, abs=1e-9)
    assert ledger["runs"][-1]["spent_usd"] == pytest.approx(api.cost, abs=1e-9)
    assert ledger["spent_usd"] <= loadtest.SPEND_CEILING_USD
    assert all(cid.startswith(f"loadtest-{data['run_id']}-") for cid in api.client_ids)
    assert "paró por el tope: sí" in capsys.readouterr().out


def test_real_run_uses_what_is_left_of_the_ceiling(tmp_path):
    ledger = tmp_path / "ledger.json"
    ledger.write_text(json.dumps({"runs": [{"spent_usd": 0.49}]}))
    api = FakeApi(per_reply=0.001)
    loadtest.main(
        real_args(
            tmp_path, "--users", "1", "--duration", "20", "--max-spend-usd", "0.5"
        ),
        factory(api),
    )
    data = json.loads((tmp_path / "r.json").read_text())
    assert data["spend_cap_usd"] == pytest.approx(0.01)
    assert data["stopped_by_budget"] is True
    assert 0.49 + api.cost <= loadtest.SPEND_CEILING_USD
    saved = json.loads(ledger.read_text())
    assert len(saved["runs"]) == 2
    assert saved["spent_usd"] <= loadtest.SPEND_CEILING_USD


def no_requests(request):
    raise AssertionError("no debe enviar peticiones")


def test_real_run_without_budget_left_exits_2(tmp_path, capsys):
    ledger = tmp_path / "ledger.json"
    ledger.write_text(json.dumps({"runs": [{"spent_usd": 0.5}]}))
    code = loadtest.main(
        real_args(tmp_path, "--max-spend-usd", "0.1"), factory(no_requests)
    )
    assert code == 2
    assert "no queda tope" in capsys.readouterr().err
    assert json.loads(ledger.read_text()) == {"runs": [{"spent_usd": 0.5}]}


def test_unreadable_ledger_exits_2(tmp_path):
    (tmp_path / "ledger.json").write_text("{no json")
    code = loadtest.main(
        real_args(tmp_path, "--max-spend-usd", "0.1"), factory(no_requests)
    )
    assert code == 2


@pytest.mark.parametrize(
    "extra",
    [
        [],
        ["--max-spend-usd", "0"],
        ["--max-spend-usd", "-1"],
        ["--max-spend-usd", "0.51"],
        ["--max-spend-usd", "0.1", "--url", "https://clipito-lite-api.onrender.com"],
        ["--max-spend-usd", "0.1", "--users", "0"],
    ],
)
def test_real_run_needs_a_valid_cap(tmp_path, extra):
    assert loadtest.main(real_args(tmp_path, *extra), factory(no_requests)) == 2
    assert not (tmp_path / "ledger.json").exists()


def test_real_run_estimates_without_metrics(tmp_path):
    api = FakeApi(metrics_status=401)
    loadtest.main(
        real_args(
            tmp_path, "--users", "1", "--duration", "1", "--max-spend-usd", "0.5"
        ),
        factory(api),
    )
    data = json.loads((tmp_path / "r.json").read_text())
    assert data["cost_source"] == "estimate"
    assert data["cost_usd"] == pytest.approx(
        data["model_replies"] * loadtest.WORST_CASE_REQUEST_USD
    )
    assert data["cost_usd"] >= api.cost


def test_real_summary_has_cost_and_codes(tmp_path):
    def answers(n):
        if n == 1:
            return httpx.Response(200, json=CLAUDE)
        kind = n % 4
        if kind == 0:
            return httpx.Response(429, json={"detail": "x", "error": "rate_limited"})
        if kind == 1:
            return httpx.Response(
                502, json={"detail": "No se pudo atender la petición"}
            )
        if kind == 2:
            return httpx.Response(
                200, json={"blocked": True, "tool_calls": [], "model": None}
            )
        return httpx.Response(200, json=CLAUDE)

    api = FakeApi(answers=answers)
    code = loadtest.main(
        real_args(
            tmp_path, "--users", "1", "--duration", "1", "--max-spend-usd", "0.5"
        ),
        factory(api),
    )
    data = json.loads((tmp_path / "r.json").read_text())
    assert code == 1
    assert set(data) == REAL_KEYS | ROUTE_KEYS
    assert data["mode"] == "real"
    assert {"200", "429:rate_limited", "502"} <= set(data["status_codes"])
    assert data["requests"] == api.asks
    assert data["blocked"] > 0 and data["model_replies"] > 0
    assert data["p50_ms"] <= data["p95_ms"] <= data["p99_ms"]
    assert data["cost_per_request_usd"] == pytest.approx(
        data["cost_usd"] / data["requests"], rel=1e-3
    )
    assert data["cost_per_model_reply_usd"] == pytest.approx(
        data["cost_usd"] / data["model_replies"], rel=1e-3
    )
    assert data["started_at"] <= data["finished_at"]


@pytest.mark.parametrize(
    ("first", "cause"),
    [
        (httpx.Response(200, json=FAKE | {"model": "fake"}), "Claude"),
        (httpx.Response(429, json={"error": "budget_exhausted"}), "budget_exhausted"),
        (httpx.Response(502, json={"detail": "x"}), "502"),
    ],
)
def test_real_run_checks_the_api_first(tmp_path, capsys, first, cause):
    api = FakeApi(answers=lambda n: first)
    code = loadtest.main(real_args(tmp_path, "--max-spend-usd", "0.1"), factory(api))
    assert code == 2
    assert api.asks == 1
    assert cause in capsys.readouterr().err
    ledger = json.loads((tmp_path / "ledger.json").read_text())
    assert ledger["runs"][-1]["requests"] == 1


def test_real_check_skips_answers_without_the_model(tmp_path, capsys):
    """La ruta de reglas y el filtro de tema no dicen qué modelo usa la API: la prueba
    sigue con la petición siguiente hasta una que llega a Claude."""

    def answers(n):
        if n == 1:
            return httpx.Response(200, json=RULES | {"model": None})
        if n == 2:
            return httpx.Response(200, json={"blocked": True, "tool_calls": []})
        return httpx.Response(200, json=CLAUDE if n % 2 else RULES)

    api = FakeApi(answers=answers)
    code = loadtest.main(
        real_args(
            tmp_path, "--users", "1", "--duration", "1", "--max-spend-usd", "0.5"
        ),
        factory(api),
    )
    data = json.loads((tmp_path / "r.json").read_text())
    assert code == 0
    assert data["requests"] == api.asks
    assert data["route_rules"] >= 1 and data["route_llm"] >= 1
    assert data["route_llm"] == data["model_replies"]
    assert data["route_rules"] + data["route_llm"] + data["blocked"] == data["requests"]
    assert "Rutas: reglas" in capsys.readouterr().out


def test_real_check_fails_when_no_request_reaches_the_model(tmp_path, capsys):
    api = FakeApi(answers=lambda n: httpx.Response(200, json=RULES))
    code = loadtest.main(real_args(tmp_path, "--max-spend-usd", "0.1"), factory(api))
    assert code == 2
    assert api.asks == len(loadtest.load_real_payloads())
    assert "ninguna petición de prueba llegó al modelo" in capsys.readouterr().err


def test_real_payloads_come_from_the_sample_contract():
    data = json.loads((ROOT / "loadtest" / "real_requests.json").read_text())
    assert (ROOT / data["source"]).exists()
    payloads = loadtest.load_real_payloads()
    assert len(payloads) == len(data["requests"]) >= 8
    for payload, item in zip(payloads, data["requests"]):
        assert set(payload) == {"request", "page_text", "page_count"}
        assert payload["page_count"] == data["page_count"] == len(data["pages"])
        assert f"Página {item['current_page']} (actual)" in payload["page_text"]
        assert len(payload["page_text"]) <= loadtest.MAX_PAGE_TEXT


def test_probe_measures_cold_and_warm(tmp_path, capsys):
    api = FakeApi()
    healthz = []

    def handler(request):
        if request.url.path == "/healthz":
            healthz.append(request)
        return api(request)

    out = tmp_path / "p.json"
    code = loadtest.main(
        [
            "--probe",
            "--url",
            "https://api.example.test",
            "--asks",
            "3",
            "--ledger",
            str(tmp_path / "ledger.json"),
            "--output",
            str(out),
        ],
        factory(handler),
    )
    data = json.loads(out.read_text())
    assert code == 0
    assert len(healthz) == 1 + loadtest.PROBE_WARM_HEALTHZ
    assert api.asks == 3 and data["asks"] == 3 and len(data["ask_ms"]) == 3
    assert data["first_healthz_code"] == "200"
    assert len(data["warm_healthz_ms"]) == loadtest.PROBE_WARM_HEALTHZ
    assert data["ask_codes"] == {"200": 3}
    assert data["models"] == ["claude-haiku-5-5"]
    assert all(cid.startswith("loadtest-probe-") for cid in api.client_ids)
    ledger = json.loads((tmp_path / "ledger.json").read_text())
    assert ledger["runs"][-1]["kind"] == "probe"
    assert ledger["runs"][-1]["spent_usd"] == pytest.approx(
        3 * loadtest.WORST_CASE_REQUEST_USD
    )


@pytest.mark.parametrize("asks", ["11", "-1"])
def test_probe_refuses_more_than_10_asks(tmp_path, asks):
    args = ["--probe", "--url", "https://api.example.test", "--asks", asks]
    args += ["--ledger", str(tmp_path / "ledger.json")]
    assert loadtest.main(args, factory(no_requests)) == 2


def test_saved_real_runs_and_ledger_stay_under_the_ceiling():
    results = ROOT / "loadtest" / "results"
    ledger_path = results / "real-spend.json"
    if not ledger_path.exists():
        pytest.skip("sin corridas reales guardadas")
    ledger = json.loads(ledger_path.read_text())
    assert loadtest.ledger_spent(ledger) <= loadtest.SPEND_CEILING_USD
    for path in results.glob("real-*.json"):
        if path == ledger_path:
            continue
        data = json.loads(path.read_text())
        assert REAL_KEYS <= set(data)
        assert data["cost_usd"] <= data["spend_cap_usd"] <= loadtest.SPEND_CEILING_USD


def test_spend_guard_counts_replies_after_the_read_at_worst_case():
    guard = loadtest.SpendGuard(cap=1.0, users=2, baseline=0.5)
    worst = loadtest.WORST_CASE_REQUEST_USD
    guard.on_reply(True)
    before = guard.replies()
    guard.on_reply(
        True
    )  # llega mientras se pide /metrics: puede no estar en la lectura
    guard.update(0.6, before)
    assert guard.spent() == pytest.approx(0.1 + worst)
    assert guard.reserve == pytest.approx(2 * worst)
    assert not guard.stop.is_set()
    guard.update(None)
    assert guard.source == "estimate"
    assert guard.spent() == pytest.approx(2 * worst)


def test_spend_guard_stops_with_the_reserve():
    worst = loadtest.WORST_CASE_REQUEST_USD
    guard = loadtest.SpendGuard(cap=0.01, users=3, baseline=None)
    guard.on_reply(True)
    assert not guard.stop.is_set()  # 0.002 + 0.006 < 0.01
    guard.on_reply(True)
    assert guard.stop.is_set()  # 0.004 + 0.006 >= 0.01
    assert guard.spent() == pytest.approx(2 * worst)
