"""Tests de `scripts/langfuse_export.py`, con Langfuse como doble (sin red)."""

from __future__ import annotations

import gzip
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import langfuse_export as export

NOW = datetime(2026, 12, 14, 9, 30, tzinfo=UTC)
ENV = {"LANGFUSE_PUBLIC_KEY": "pk-test", "LANGFUSE_SECRET_KEY": "sk-secret-value"}


def client_for(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def langfuse(observations=(), scores=(), score_status=200):
    requests = []

    def handler(request):
        requests.append(request)
        path = request.url.path
        if path.endswith("/observations"):
            return httpx.Response(200, json={"data": list(observations), "meta": {}})
        if path.endswith("/v3/scores"):
            if score_status != 200:
                return httpx.Response(score_status)
            return httpx.Response(200, json={"data": list(scores), "meta": {}})
        if path.endswith("/v2/scores"):
            return httpx.Response(
                200, json={"data": list(scores), "meta": {"totalPages": 1}}
            )
        return httpx.Response(404)

    return client_for(handler), requests


@pytest.fixture(autouse=True)
def no_dotenv(monkeypatch):
    # El `.env` real de la raíz no debe aportar claves a los tests.
    monkeypatch.setattr(export, "load_env", lambda path, environ: None)


def run(tmp_path, client, argv=(), environ=None):
    out = tmp_path / "out.json.gz"
    code = export.main(
        [*argv, "--output", str(out)],
        environ=dict(ENV if environ is None else environ),
        client=client,
        now=NOW,
        sleep=lambda _s: None,
    )
    return code, out


def read(out):
    return json.loads(gzip.open(out, "rt", encoding="utf-8").read())


RAW_OBS = {
    "id": "o1",
    "traceId": "t1",
    "type": "GENERATION",
    "name": "haiku",
    "startTime": "2026-12-10T10:00:00.000Z",
    "endTime": "2026-12-10T10:00:01.000Z",
    "latency": 1.0,
    "model": "claude",
    "usageDetails": {"input": 10, "output": 2},
    "totalCost": 0.01,
    "input": "texto de la petición",
    "output": "llamadas de la IA",
    "userId": "user-1",
    "sessionId": "s-1",
    "metadata": {
        "prompt_version": "v1",
        "outcome": "ok",
        "latency_seconds": 1.5,
        "document_text": "texto del documento",
        "events": [
            {
                "guard": "topic",
                "reason": "off_topic",
                "source": "rules",
                "name": "fill",
                "index": 0,
                "text": "secreto",
            }
        ],
    },
}
RAW_SCORE = {
    "id": "sc1",
    "traceId": "t1",
    "observationId": "o1",
    "name": "user_feedback",
    "value": 1,
    "dataType": "NUMERIC",
    "source": "API",
    "timestamp": "2026-12-10T10:05:00.000Z",
    "comment": "comentario libre",
    "userId": "user-1",
}


def test_export_keeps_only_the_whitelist(tmp_path):
    client, _ = langfuse([RAW_OBS], [RAW_SCORE])
    code, out = run(tmp_path, client)
    assert code == 0
    data = read(out)
    assert list(data) == ["since", "until", "generated_at", "observations", "scores"]
    assert data["since"] == "2026-12-07" and data["until"] == "2026-12-14"
    obs = data["observations"][0]
    assert obs["metadata"] == {
        "prompt_version": "v1",
        "outcome": "ok",
        "latency_seconds": 1.5,
        "events": [
            {
                "guard": "topic",
                "reason": "off_topic",
                "source": "rules",
                "name": "fill",
                "index": 0,
            }
        ],
    }
    text = json.dumps(data)
    for forbidden in (
        "texto de la petición",
        "llamadas de la IA",
        "user-1",
        "s-1",
        "comentario libre",
        "texto del documento",
        "secreto",
    ):
        assert forbidden not in text
    assert data["scores"][0] == {
        k: v for k, v in RAW_SCORE.items() if k not in ("comment", "userId")
    }


def test_empty_week_writes_empty_lists(tmp_path):
    client, _ = langfuse()
    code, out = run(tmp_path, client)
    assert code == 0
    data = read(out)
    assert data["observations"] == [] and data["scores"] == []


def test_missing_keys_exit_2_without_file(tmp_path):
    client, requests = langfuse()
    code, out = run(tmp_path, client, environ={"LANGFUSE_PUBLIC_KEY": "pk"})
    assert code == 2 and not out.exists() and not requests


def test_invalid_period_exit_2(tmp_path, capsys):
    client, _ = langfuse()
    for argv in (
        ["--since", "2026-12-14", "--until", "2026-12-14"],
        ["--since", "ayer"],
    ):
        code, out = run(tmp_path, client, argv)
        assert code == 2 and not out.exists()
    assert ENV["LANGFUSE_SECRET_KEY"] not in capsys.readouterr().err


def test_langfuse_failure_exit_1_without_file(tmp_path):
    client = client_for(lambda request: httpx.Response(503))
    code, out = run(tmp_path, client)
    assert code == 1 and not out.exists()
    assert list(tmp_path.iterdir()) == []


def test_network_error_exit_1(tmp_path):
    def boom(request):
        raise httpx.ConnectError("sin red")

    code, out = run(tmp_path, client_for(boom))
    assert code == 1 and not out.exists()


def test_scores_fall_back_to_v2(tmp_path):
    client, requests = langfuse([], [RAW_SCORE], score_status=404)
    code, out = run(tmp_path, client)
    assert code == 0
    assert len(read(out)["scores"]) == 1
    assert any(r.url.path.endswith("/v2/scores") for r in requests)


def test_rate_limit_retries(tmp_path):
    calls = {"n": 0}

    def handler(request):
        if request.url.path.endswith("/observations"):
            calls["n"] += 1
            if calls["n"] == 1:
                return httpx.Response(429, headers={"Retry-After": "1"})
            return httpx.Response(200, json={"data": [], "meta": {}})
        return httpx.Response(200, json={"data": [], "meta": {}})

    code, _ = run(tmp_path, client_for(handler))
    assert code == 0 and calls["n"] == 2


def test_default_period_is_the_last_seven_days(tmp_path):
    client, _ = langfuse()
    code, out = run(tmp_path, client)
    assert code == 0
    data = read(out)
    assert (data["since"][:10], data["until"][:10]) == ("2026-12-07", "2026-12-14")
    assert data["generated_at"]
    assert list(data) == ["since", "until", "generated_at", "observations", "scores"]


WORKFLOW = (
    Path(__file__).resolve().parents[2]
    / ".github"
    / "workflows"
    / "langfuse-export.yml"
)


def test_workflow_shape():
    import re

    text = WORKFLOW.read_text(encoding="utf-8")
    assert 'cron: "0 6 * * 1"' in text
    assert "workflow_dispatch:" in text
    assert "permissions:\n  contents: read" in text
    assert "retention-days: 23" in text
    assert "name: langfuse-export-${{ steps.export.outputs.since }}_" in text
    uses = re.findall(r"uses:\s*(\S+)", text)
    assert uses
    for ref in uses:
        assert re.fullmatch(r"[\w./-]+@v\d+\.\d+\.\d+", ref), ref
    secrets = set(re.findall(r"\$\{\{\s*secrets\.(\w+)", text))
    assert secrets <= {"LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_HOST"}


def test_workflow_skips_without_secrets(tmp_path):
    import subprocess

    text = WORKFLOW.read_text(encoding="utf-8")
    block = text.split("name: Comprobar los secretos de Langfuse", 1)[1]
    run_part = block.split("run: |\n", 1)[1].split("\n\n", 1)[0]
    script = "\n".join(line[10:] for line in run_part.splitlines())
    out, summary = tmp_path / "out", tmp_path / "summary"
    env = {
        "PATH": "/usr/bin:/bin",
        "GITHUB_OUTPUT": str(out),
        "GITHUB_STEP_SUMMARY": str(summary),
        "LANGFUSE_PUBLIC_KEY": "",
        "LANGFUSE_SECRET_KEY": "algo",
    }
    result = subprocess.run(
        ["bash", "-c", script], env=env, capture_output=True, check=False, text=True
    )
    assert result.returncode == 0
    assert "::notice::" in result.stdout and "LANGFUSE_PUBLIC_KEY" in result.stdout
    assert "LANGFUSE_PUBLIC_KEY" in summary.read_text()
    assert "algo" not in result.stdout + summary.read_text()
    assert "ready=false" in out.read_text()
    steps = text.split("steps:", 1)[1]
    gated = steps.count("if: steps.secrets.outputs.ready == 'true'")
    assert gated >= 5
