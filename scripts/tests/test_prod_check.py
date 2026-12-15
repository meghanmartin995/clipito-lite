"""Tests de `scripts/prod_check.py`, con la API y el conversor como dobles (sin red)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import prod_check

API = "https://api.example"
CONVERTER = "https://conv.example"
DETAILS = {
    "status": "ok",
    "database": "ok",
    "counters": "postgres",
    "converter": "configured",
    "ai": "ok",
    "topic_doubtful_month": 0,
}


def fake(details=None, convert_status=200, ask_status=200, ask_body=None, down=False):
    requests = []
    details = DETAILS if details is None else details

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        url = str(request.url)
        if down:
            raise httpx.ConnectError("sin red", request=request)
        if url == f"{API}/healthz":
            return httpx.Response(200, json={"status": "ok"})
        if url == f"{API}/healthz/details":
            return httpx.Response(200, json=details)
        if url == f"{CONVERTER}/health":
            return httpx.Response(200, json={"status": "up"})
        if url == f"{API}/api/convert":
            if convert_status != 200:
                return httpx.Response(convert_status, json={"error": "limit_reached"})
            return httpx.Response(200, content=b"%PDF-1.7 ...")
        if url == f"{API}/api/ask":
            body = ask_body or {
                "blocked": False,
                "tool_calls": [{"name": "answer", "input": {"text": "Un contrato."}}],
                "model": "claude-haiku-5-5",
                "route": "llm",
            }
            return httpx.Response(ask_status, json=body)
        return httpx.Response(404)

    return requests, lambda: httpx.Client(transport=httpx.MockTransport(handler))


def run(make_client, *extra):
    return prod_check.main(["--api", API, "--converter", CONVERTER, *extra], make_client)


def test_everything_answers(capsys, tmp_path, monkeypatch):
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    requests, make_client = fake()
    assert run(make_client) == 0
    out = capsys.readouterr().out
    assert out.count("| bien |") == 5
    assert "Comprobación de producción" in summary.read_text(encoding="utf-8")
    ask = next(r for r in requests if r.url.path == "/api/ask")
    assert ask.headers["X-Client-Id"] == prod_check.CLIENT_ID
    assert "?" in json.loads(ask.content)["request"]


def test_database_down_fails(capsys, monkeypatch):
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    _, make_client = fake({**DETAILS, "database": "unavailable", "counters": "memory"})
    assert run(make_client) == 1
    assert "| Base de datos | falla | unavailable, contadores en memory |" in capsys.readouterr().out


def test_budget_exhausted_skips_the_ai_call(capsys, monkeypatch):
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    requests, make_client = fake({**DETAILS, "ai": "budget_exhausted"})
    assert run(make_client) == 0
    assert all(r.url.path != "/api/ask" for r in requests)
    assert "| IA | sin comprobar | presupuesto del mes agotado" in capsys.readouterr().out


def test_ai_without_key_fails(monkeypatch):
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    requests, make_client = fake({**DETAILS, "ai": "not_configured"})
    assert run(make_client) == 1
    assert all(r.url.path != "/api/ask" for r in requests)


def test_a_rules_answer_or_a_block_is_not_the_ai(monkeypatch):
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    _, make_client = fake(ask_body={"blocked": False, "tool_calls": [], "route": "rules"})
    assert run(make_client) == 1


def test_limits_of_the_day_are_not_failures(capsys, monkeypatch):
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    _, make_client = fake(convert_status=429, ask_status=429, ask_body={"error": "limit_reached"})
    assert run(make_client) == 0
    out = capsys.readouterr().out
    assert "límite del día de esta IP" in out
    assert "429 limit_reached" in out


def test_no_network_fails_every_check(monkeypatch):
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    _, make_client = fake(down=True)
    assert run(make_client) == 1


def test_flags_skip_the_converter_and_the_ai(monkeypatch):
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    requests, make_client = fake()
    assert run(make_client, "--no-ai", "--no-convert") == 0
    assert [r.url.path for r in requests] == ["/healthz", "/healthz/details"]
