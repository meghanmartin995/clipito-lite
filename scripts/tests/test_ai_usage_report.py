"""Tests de `scripts/ai_usage_report.py`, con Langfuse como doble (sin red)."""

from __future__ import annotations

import ast
import json
import os
import re
import subprocess
import sys
from datetime import UTC, date, datetime
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ai_usage_report as report

NOW = datetime(2026, 12, 15, 9, 30, tzinfo=UTC)
SECRET = "sk-secret-value"
USER_ID = "user-abc-123"


def obs(name, start="2026-12-10T10:00:00.000Z", **extra):
    return {
        "id": f"id-{name}-{start}",
        "traceId": "trace-1",
        "userId": USER_ID,
        "startTime": start,
        "name": name,
        **extra,
    }


def asks_and_haikus():
    return [
        obs("ask", metadata={"prompt_version": "v1", "latency_seconds": 1.0}),
        obs("ask", metadata={"prompt_version": "v2", "latency_seconds": 3.0}),
        obs(
            "ask", start="2026-12-11T10:00:00.000Z", metadata='{"latency_seconds": 2.0}'
        ),
        obs(
            "haiku",
            usageDetails={
                "input": 100,
                "output": 10,
                "cache_read_input_tokens": 400,
                "cache_creation_input_tokens": 30,
            },
            totalCost=0.25,
        ),
        obs("haiku", inputUsage=50, outputUsage=5, costDetails={"total": 0.75}),
        obs("guard_topic", metadata={"reason": "off_topic"}),
        obs("guard_output", metadata={"reason": "too_many_steps"}),
    ]


class Fake:
    """Doble de Langfuse: guarda las peticiones y responde con una función."""

    def __init__(self, handler):
        self.requests = []
        self._handler = handler
        self.client = httpx.Client(transport=httpx.MockTransport(self._handle))

    def _handle(self, request):
        self.requests.append(request)
        return self._handler(request)


def paged(observations_pages, scores=None, scores_status=200):
    def handler(request):
        path = request.url.path
        if path == "/api/public/v2/observations":
            index = int(request.url.params.get("cursor", "0"))
            body = {"data": observations_pages[index], "meta": {}}
            if index + 1 < len(observations_pages):
                body["meta"]["cursor"] = str(index + 1)
            return httpx.Response(200, json=body)
        if path == "/api/public/v3/scores":
            if scores_status != 200:
                return httpx.Response(scores_status, json={})
            return httpx.Response(200, json={"data": scores or [], "meta": {}})
        return httpx.Response(404, json={})

    return handler


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(report, "ROOT", tmp_path)
    return {"LANGFUSE_PUBLIC_KEY": "pk-1", "LANGFUSE_SECRET_KEY": SECRET}


def run(env, fake, tmp_path, *extra):
    output = tmp_path / "out.md"
    code = report.main(
        [
            "--output",
            str(output),
            "--since",
            "2026-12-09",
            "--until",
            "2026-12-15",
            *extra,
        ],
        environ=env,
        client=fake.client,
        now=NOW,
        sleep=lambda _: None,
    )
    return code, output


def test_percentile_nearest_rank():
    assert report.percentile([], 0.5) is None
    assert report.percentile([4, 1, 3, 2], 0.5) == 2
    assert report.percentile([4, 1, 3, 2], 0.95) == 4
    assert report.percentile([7], 0.95) == 7


def test_report_with_data(env, tmp_path):
    scores = [
        {"timestamp": "2026-12-10T12:00:00.000Z", "value": 1},
        {"timestamp": "2026-12-10T13:00:00.000Z", "value": 0},
    ]
    fake = Fake(paged([asks_and_haikus()], scores))
    code, output = run(env, fake, tmp_path)
    text = output.read_text(encoding="utf-8")
    assert code == 0
    assert "| Peticiones | 3 |" in text
    assert "| Tokens de entrada | 150 |" in text
    assert "| Tokens de salida | 15 |" in text
    assert "| Tokens de entrada leídos de caché | 400 |" in text
    assert "| Tokens de entrada escritos en caché | 30 |" in text
    assert "| Coste | 1.0000 $ |" in text
    assert "| Latencia p50 | 2.00 s |" in text
    assert "| Latencia p95 | 3.00 s |" in text
    assert "| `guard_topic` | `off_topic` | 1 |" in text
    assert "| `v1` | 1 |" in text and "| `desconocida` | 1 |" in text
    assert "50% (1/2)" in text
    assert "(10.00%); quedan 9.0000 $" in text
    assert "| 2026-12-10 | 2 |" in text and "| 2026-12-11 | 1 |" in text
    assert "2026-12-15 09:30 UTC" in text


def test_pagination_with_empty_page_and_no_io(env, tmp_path):
    pages = [[obs("ask")], [], [obs("ask")]]
    fake = Fake(paged(pages))
    code, output = run(env, fake, tmp_path)
    assert code == 0
    assert "| Peticiones | 2 |" in output.read_text(encoding="utf-8")
    calls = [r for r in fake.requests if r.url.path == "/api/public/v2/observations"]
    assert len(calls) == 3
    assert all(r.url.params["limit"] == "1000" for r in calls)
    assert all("io" not in r.url.params["fields"].split(",") for r in calls)
    assert [r.url.params.get("cursor") for r in calls] == [None, "1", "2"]
    assert not any(r.url.path.endswith("/traces") for r in fake.requests)


def test_no_feedback_scores(env, tmp_path):
    fake = Fake(paged([[obs("ask")]], scores=[]))
    code, output = run(env, fake, tmp_path)
    assert code == 0
    assert "`user_feedback` no existe en el periodo" in output.read_text(
        encoding="utf-8"
    )


def test_scores_fall_back_to_v2_then_report_status(env, tmp_path):
    def handler(request):
        if request.url.path == "/api/public/v2/observations":
            return httpx.Response(200, json={"data": [obs("ask")], "meta": {}})
        if request.url.path == "/api/public/v3/scores":
            return httpx.Response(404, json={})
        return httpx.Response(410, json={})

    fake = Fake(handler)
    code, output = run(env, fake, tmp_path)
    assert code == 0
    assert any(r.url.path == "/api/public/v2/scores" for r in fake.requests)
    assert "no disponible (código HTTP 410)" in output.read_text(encoding="utf-8")


def test_scores_v2_used_when_v3_missing(env, tmp_path):
    def handler(request):
        if request.url.path == "/api/public/v2/observations":
            return httpx.Response(200, json={"data": [obs("ask")], "meta": {}})
        if request.url.path == "/api/public/v3/scores":
            return httpx.Response(405, json={})
        score = {"timestamp": "2026-12-10T12:00:00.000Z", "value": 1}
        return httpx.Response(200, json={"data": [score], "meta": {"totalPages": 1}})

    code, output = run(env, Fake(handler), tmp_path)
    assert code == 0
    assert "100% (1/1)" in output.read_text(encoding="utf-8")


def test_empty_period(env, tmp_path):
    code, output = run(env, Fake(paged([[]])), tmp_path)
    text = output.read_text(encoding="utf-8")
    assert code == 0
    assert "| Peticiones | 0 |" in text
    assert "| Latencia p50 | no disponible |" in text
    assert "Sin peticiones en el periodo." in text
    assert "| 2026-" not in text


def test_build_usage_is_preserved(env, tmp_path):
    output = tmp_path / "out.md"
    output.write_text(
        f"viejo\n{report.BUILD_START}\nMis cifras\n\nSegundo párrafo\n{report.BUILD_END}\n",
        encoding="utf-8",
    )
    code, _ = run(env, Fake(paged([[obs("ask")]])), tmp_path)
    text = output.read_text(encoding="utf-8")
    assert code == 0
    assert "Mis cifras\n\nSegundo párrafo" in text
    assert "viejo" not in text
    assert report.BUILD_PENDING not in text


def test_ask_cost_block_is_preserved_in_its_section(env, tmp_path):
    output = tmp_path / "out.md"
    output.write_text(
        f"viejo\n{report.ASK_COST_START}\nAntes 1 $\n\nDespués 0,5 $\n{report.ASK_COST_END}\n"
        f"{report.BUILD_START}\nMis cifras\n{report.BUILD_END}\n",
        encoding="utf-8",
    )
    code, _ = run(env, Fake(paged([[obs("ask")]])), tmp_path)
    text = output.read_text(encoding="utf-8")
    assert code == 0
    assert "Antes 1 $\n\nDespués 0,5 $" in text
    assert "Mis cifras" in text
    assert report.ASK_COST_PENDING not in text
    assert text.index(report.ASK_COST_START) < text.index("## Uso de IA para construir")


def test_ask_cost_pending_without_file_or_with_bad_marks(env, tmp_path):
    _, output = run(env, Fake(paged([[]])), tmp_path)
    text = output.read_text(encoding="utf-8")
    assert report.ASK_COST_START in text and report.ASK_COST_PENDING in text
    s, e = report.ASK_COST_START, report.ASK_COST_END
    for broken in (f"{e}\nx\n{s}", f"{s}\na\n{e}\n{s}\nb\n{e}", "sin marcas"):
        assert report.extract_ask_cost(broken) is None


def test_build_usage_pending_without_file_or_with_bad_marks(env, tmp_path):
    _, output = run(env, Fake(paged([[]])), tmp_path)
    text = output.read_text(encoding="utf-8")
    assert report.BUILD_START in text and report.BUILD_PENDING in text
    for broken in (
        f"{report.BUILD_END}\nx\n{report.BUILD_START}",
        f"{report.BUILD_START}\na\n{report.BUILD_END}\n{report.BUILD_START}\nb\n{report.BUILD_END}",
        "sin marcas",
    ):
        assert report.extract_build_usage(broken) is None


def test_missing_keys_exit_2_and_do_not_touch_output(env, tmp_path):
    output = tmp_path / "out.md"
    output.write_text("intacto", encoding="utf-8")
    del env["LANGFUSE_SECRET_KEY"]
    fake = Fake(paged([[]]))
    code, _ = run(env, fake, tmp_path)
    assert code == 2
    assert output.read_text(encoding="utf-8") == "intacto"
    assert fake.requests == []


def test_keys_from_dotenv_keep_environment(env, tmp_path, capsys):
    (tmp_path / ".env").write_text(
        '# c\nLANGFUSE_PUBLIC_KEY="pk-file"\nLANGFUSE_SECRET_KEY=sk-file\nLANGFUSE_HOST=http://file\n',
        encoding="utf-8",
    )
    environ = {"LANGFUSE_HOST": "https://env.example/"}
    fake = Fake(paged([[]]))
    code, _ = run(environ, fake, tmp_path)
    assert code == 0
    assert environ["LANGFUSE_PUBLIC_KEY"] == "pk-file"
    assert environ["LANGFUSE_HOST"] == "https://env.example/"
    assert fake.requests[0].url.host == "env.example"
    assert fake.requests[0].url.path == "/api/public/v2/observations"


def test_langfuse_failure_exit_1(env, tmp_path, capsys):
    output = tmp_path / "out.md"
    output.write_text("intacto", encoding="utf-8")
    fake = Fake(lambda request: httpx.Response(500, json={}))
    code, _ = run(env, fake, tmp_path)
    err = capsys.readouterr().err
    assert code == 1
    assert "/api/public/v2/observations" in err and "500" in err
    assert SECRET not in err
    assert output.read_text(encoding="utf-8") == "intacto"


def test_network_error_exit_1(env, tmp_path, capsys):
    def handler(request):
        raise httpx.ConnectError(f"no route {SECRET}")

    code, _ = run(env, Fake(handler), tmp_path)
    assert code == 1
    assert SECRET not in capsys.readouterr().err


def test_rate_limit_waits_and_retries(env, tmp_path):
    calls = {"n": 0}
    waits = []

    def handler(request):
        calls["n"] += 1
        if request.url.path == "/api/public/v2/observations" and calls["n"] == 1:
            return httpx.Response(429, headers={"Retry-After": "7"})
        return paged([[obs("ask")]])(request)

    output = tmp_path / "out.md"
    code = report.main(
        ["--output", str(output), "--since", "2026-12-09", "--until", "2026-12-15"],
        environ=env,
        client=Fake(handler).client,
        now=NOW,
        sleep=waits.append,
    )
    assert code == 0
    assert waits == [7.0]
    assert "| Peticiones | 1 |" in output.read_text(encoding="utf-8")


def test_retry_delay_caps_and_defaults():
    assert report._retry_delay("1000") == report.RETRY_AFTER_MAX
    assert report._retry_delay("abc") == report.RETRY_AFTER_DEFAULT
    assert report._retry_delay(None) == report.RETRY_AFTER_DEFAULT


def test_rate_limit_gives_up_after_retries(env, tmp_path):
    fake = Fake(lambda request: httpx.Response(429))
    code, _ = run(env, fake, tmp_path)
    assert code == 1
    assert len(fake.requests) == report.RATE_LIMIT_RETRIES + 1


@pytest.mark.parametrize(
    "args", [["--since", "2026-12-20", "--until", "2026-12-10"], ["--since", "ayer"]]
)
def test_invalid_period_exit_2(env, tmp_path, args):
    fake = Fake(paged([[]]))
    code = report.main(args, environ=env, client=fake.client, now=NOW)
    assert code == 2
    assert fake.requests == []


def test_report_has_no_personal_data(env, tmp_path):
    fake = Fake(
        paged(
            [asks_and_haikus() + [obs("guard_topic", metadata={"events": [USER_ID]})]]
        )
    )
    _, output = run(env, fake, tmp_path)
    text = output.read_text(encoding="utf-8")
    assert USER_ID not in text and "trace-1" not in text and "id-ask" not in text
    assert SECRET not in text


def test_edge_values():
    assert report._latency({"latency": 2.5}) == 2.5
    assert report._latency({"metadata": '{"latency_seconds": 4}'}) == 4.0
    assert report._latency({"metadata": "no json"}) is None
    assert report._tokens({"inputUsage": 3, "outputUsage": 4}) == (3, 4, 0, 0)
    assert report._cost({"costDetails": {"total": 0.5}}) == 0.5
    assert report._cost({}) == 0.0


def test_host_defaults_and_trailing_slash(env, tmp_path):
    fake = Fake(paged([[]]))
    env["LANGFUSE_HOST"] = ""
    run(env, fake, tmp_path)
    assert fake.requests[0].url.host == "cloud.langfuse.com"
    fake = Fake(paged([[]]))
    env["LANGFUSE_HOST"] = "https://x.example/"
    run(env, fake, tmp_path)
    assert str(fake.requests[0].url).startswith(
        "https://x.example/api/public/v2/observations"
    )


def test_json_serializable_scores_result():
    assert json.dumps(report.ScoresResult().scores) == "[]"


def test_latency_skips_requests_that_did_not_reach_the_model():
    observations = [
        obs("ask", metadata={"outcome": "ok", "latency_seconds": 4.0}),
        obs("ask", metadata={"outcome": "blocked", "latency_seconds": 0.0}),
        obs("ask", metadata={"outcome": "limited", "latency_seconds": 0.0}),
    ]
    result = report.summarize(
        observations,
        report.ScoresResult(),
        date(2026, 12, 9),
        date(2026, 12, 15),
    )
    assert result.total.asks == 3
    assert result.total.latencies == [4.0]


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/ai-usage.yml").read_text(encoding="utf-8")


def test_latency_falls_back_to_span_latency():
    assert (
        report._latency({"latency": 2.5, "metadata": {"latency_seconds": 1.0}}) == 1.0
    )
    assert report._latency({"latency": 2.5}) == 2.5
    assert report._latency({}) is None


def test_build_usage_block_of_the_real_document_survives_regeneration(env, tmp_path):
    real = (ROOT / "docs/ai-usage.md").read_text(encoding="utf-8")
    block = report.extract_build_usage(real)
    assert block is not None and block.strip()
    output = tmp_path / "out.md"
    output.write_text(real, encoding="utf-8")
    code, _ = run(env, Fake(paged([[obs("ask")]])), tmp_path)
    assert code == 0
    text = output.read_text(encoding="utf-8")
    assert report.extract_build_usage(text) == block
    assert report.BUILD_PENDING not in text
    assert text != real


def test_script_imports_stdlib_and_httpx_only():
    tree = ast.parse((ROOT / "scripts/ai_usage_report.py").read_text(encoding="utf-8"))
    modules = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom) and node.level == 0:
            modules.add((node.module or "").split(".")[0])
    assert modules - set(sys.stdlib_module_names) == {"httpx"}


def test_requirements_pin_httpx_like_api():
    def pin(path):
        text = (ROOT / path).read_text(encoding="utf-8")
        return re.search(r"^httpx==\S+$", text, re.MULTILINE).group(0)

    assert pin("scripts/requirements.txt") == pin("api/requirements.txt")


def test_workflow_shape():
    assert re.search(r"^on:\n  workflow_dispatch:\n", WORKFLOW, re.MULTILINE)
    assert "push:" not in WORKFLOW and "schedule:" not in WORKFLOW
    assert "contents: write" in WORKFLOW and "pull-requests: write" in WORKFLOW
    assert "ref: staging" in WORKFLOW
    assert "LANGFUSE_PUBLIC_KEY: ${{ secrets.LANGFUSE_PUBLIC_KEY }}" in WORKFLOW
    assert "LANGFUSE_SECRET_KEY: ${{ secrets.LANGFUSE_SECRET_KEY }}" in WORKFLOW
    assert "LANGFUSE_HOST: ${{ secrets.LANGFUSE_HOST }}" in WORKFLOW
    assert "gh pr create --base staging" in WORKFLOW
    assert "GH_TOKEN: ${{ github.token }}" in WORKFLOW
    for use in re.findall(r"uses: (\S+)", WORKFLOW):
        assert re.fullmatch(r"actions/[\w-]+@v\d+\.\d+\.\d+", use), use


def test_workflow_skips_without_secrets():
    check = WORKFLOW.split("- name: Check the Langfuse secrets")[1].split("- uses:")[0]
    assert "exit 1" not in check
    assert "LANGFUSE_PUBLIC_KEY" in check and "LANGFUSE_SECRET_KEY" in check
    assert "ready=false" in check and "::notice::" in check
    assert "echo $LANGFUSE" not in check and 'echo "$LANGFUSE' not in check
    later = WORKFLOW.split("- uses: actions/checkout")[1]
    steps = re.split(r"\n      - ", later)
    assert all("steps.secrets.outputs.ready == 'true'" in step for step in steps[1:])
    assert "steps.secrets.outputs.ready == 'true'" in later.split("\n      - ")[0]


def _run_pr_step(tmp_path, new_text):
    step = WORKFLOW.split("- name: Open the pull request")[1]
    script = step.split("run: |\n")[1].replace("${{ github.run_id }}", "7")
    script = "\n".join(line[10:] for line in script.splitlines())
    tmp_path.mkdir(parents=True)
    remote = tmp_path / "remote.git"
    repo = tmp_path / "repo"
    git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
    subprocess.run(["git", "init", "-q", "--bare", str(remote)], check=True)
    (repo / "docs").mkdir(parents=True)
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    subprocess.run(
        ["git", "remote", "add", "origin", str(remote)], cwd=repo, check=True
    )
    report = repo / "docs/ai-usage.md"
    report.write_text("Generado el 2026-12-01 (A)\nfila 1\n", encoding="utf-8")
    subprocess.run([*git, "add", "."], cwd=repo, check=True)
    subprocess.run([*git, "commit", "-qm", "x"], cwd=repo, check=True)
    report.write_text(new_text, encoding="utf-8")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    gh = bin_dir / "gh"
    gh.write_text(f'#!/bin/sh\necho "$@" >> {tmp_path}/gh.log\n', encoding="utf-8")
    gh.chmod(0o755)
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}", "GH_TOKEN": "x"}
    env["GITHUB_STEP_SUMMARY"] = str(tmp_path / "summary.md")
    env.update(GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t")
    env.update(GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")
    subprocess.run(["bash", "-c", script], cwd=repo, env=env, check=True)
    opened = (tmp_path / "gh.log").exists()
    pushed = subprocess.run(
        ["git", "branch", "--list", "ai-usage/*"],
        cwd=remote,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    commits = subprocess.run(
        ["git", "rev-list", "--count", "--all"],
        cwd=repo,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    return opened, bool(pushed), commits, (tmp_path / "summary.md").exists()


def test_workflow_ignores_generated_line(tmp_path):
    only_date = "Generado el 2026-12-14 (B)\nfila 1\n"
    opened, pushed, commits, said = _run_pr_step(tmp_path / "a", only_date)
    assert (opened, pushed, commits, said) == (False, False, "1", True)
    other_line = "Generado el 2026-12-14 (B)\nfila 2\n"
    opened, pushed, commits, said = _run_pr_step(tmp_path / "b", other_line)
    assert (opened, pushed, commits) == (True, True, "2")


def test_summary_sums_cache_tokens_and_missing_keys_count_zero():
    observations = [
        obs(
            "ask",
            metadata={"latency_seconds": 1.0},
        ),
        obs(
            "haiku",
            usageDetails={
                "input": 10,
                "output": 5,
                "cache_read_input_tokens": 300,
                "cache_creation_input_tokens": 20,
            },
        ),
        obs(
            "haiku",
            usageDetails={
                "input": 1,
                "output": 1,
                "cache_read_input_tokens": "x",
                "cache_creation_input_tokens": None,
            },
        ),
        obs("haiku", usageDetails={"input": 2, "output": 2}),
        obs("haiku", usageDetails={"input": 4, "cache_read_input_tokens": 50}),
    ]
    summary = report.summarize(
        observations,
        report.ScoresResult(),
        date(2026, 12, 9),
        date(2026, 12, 15),
    )
    assert summary.total.cache_read_tokens == 350
    assert summary.total.cache_write_tokens == 20
    assert summary.total.input_tokens == 17


# --- Origen de cada traza (issue 104) -----------------------------------------------------


def traced(name, trace, start="2026-12-15T10:00:00.000Z", **extra):
    return {
        "id": f"{trace}-{name}",
        "traceId": trace,
        "startTime": start,
        "name": name,
        **extra,
    }


def process(instance, service="unknown_service:python3.12", **metadata):
    return {
        "resourceAttributes.service.instance.id": instance,
        "resourceAttributes.service.name": service,
        **metadata,
    }


def origin_observations():
    ok = {"outcome": "ok", "latency_seconds": 1.0}
    blocked = {"outcome": "blocked", "latency_seconds": 0.01}
    return [
        # Etiquetadas por la API desde la issue 104.
        traced("ask", "t-prod", environment="production", metadata=ok),
        traced("haiku", "t-prod", environment="production", totalCost=0.5),
        traced("ask", "t-dev", environment="development", metadata=ok),
        traced("ask", "t-staging", environment="staging", metadata=ok),
        traced(
            "ask",
            "t-load",
            environment="loadtest",
            userId="loadtest-1",
            metadata=blocked,
        ),
        # Anteriores: `default`.
        traced(
            "ask",
            "t-eval",
            environment="default",
            userId="eval-r1-n01",
            metadata=process("proc-eval") | ok,
        ),
        traced("haiku", "t-eval", environment="default", totalCost=0.25),
        traced(
            "ask",
            "t-eval-proc",
            environment="default",
            metadata=process("proc-eval") | ok,
        ),
        traced(
            "ask",
            "t-py314",
            environment="default",
            metadata=process("proc-x", "unknown_service:python3.14") | ok,
        ),
        traced(
            "ask",
            "t-window",
            start="2026-12-15T16:07:30.000Z",
            environment="default",
            metadata=process("proc-render") | ok,
        ),
        traced(
            "ask",
            "t-old-load",
            environment="default",
            userId="loadtest-probe-1",
            metadata=ok,
        ),
        traced(
            "ask",
            "t-unknown",
            environment="default",
            metadata=process("proc-render") | blocked,
        ),
        traced(
            "experiment-item-run",
            "t-experiment",
            environment="sdk-experiment",
        ),
    ]


WINDOW = [
    (
        datetime(2026, 12, 15, 16, 7, 20, tzinfo=UTC),
        datetime(2026, 12, 15, 16, 7, 40, tzinfo=UTC),
    )
]


def test_traces_are_split_by_origin():
    origins = report.classify_traces(origin_observations(), WINDOW)
    assert origins == {
        "t-prod": "demo",
        "t-dev": "development",
        "t-staging": "development",
        "t-load": "loadtest",
        "t-eval": "eval",
        "t-eval-proc": "development",
        "t-py314": "development",
        "t-window": "loadtest",
        "t-old-load": "loadtest",
        "t-unknown": "unknown",
        "t-experiment": "unknown",
    }


def test_eval_process_found_after_its_other_traces():
    observations = list(reversed(origin_observations()))
    origins = report.classify_traces(observations, WINDOW)
    assert origins["t-eval-proc"] == "development"
    assert origins["t-eval"] == "eval"


def test_origin_table_has_counts_cost_latency_block_rate_and_days():
    summary = report.summarize(
        origin_observations(),
        report.ScoresResult(),
        date(2026, 12, 9),
        date(2026, 12, 15),
        WINDOW,
    )
    assert list(summary.origins) == [
        "demo",
        "development",
        "eval",
        "loadtest",
        "unknown",
    ]
    assert summary.origins["demo"].asks == 1
    assert summary.origins["demo"].cost == 0.5
    assert summary.origins["eval"].cost == 0.25
    assert summary.origins["development"].asks == 4
    assert summary.origins["loadtest"].asks == 3
    assert summary.origins["loadtest"].blocked == 1
    assert summary.origins["unknown"].asks == 1
    assert summary.origins["unknown"].blocked == 1
    assert summary.origins["unknown"].latencies == []
    assert summary.origin_days["2026-12-15"]["development"] == 4
    assert sum(s.asks for s in summary.origins.values()) == summary.total.asks
    text = report.render_report(summary, None, NOW)
    assert "### Por origen" in text
    demo_row = next(line for line in text.splitlines() if line.startswith("| Demo en"))
    assert "| 1 | 0 (0%) |" in demo_row and "0.5000 $" in demo_row
    assert "| 2026-12-15 | 2026-12-15 |" in demo_row
    load_row = next(line for line in text.splitlines() if line.startswith("| Pruebas"))
    assert "| 3 | 1 (33%) |" in load_row
    assert "| 2026-12-15 | 1 | 4 | 1 | 3 | 1 |" in text
    assert "como mucho 2 de 10 peticiones (20%)" in text
    assert text.count("De todos los orígenes.") == 3
    assert "loadtest-1" not in text and "eval-r1" not in text


def test_load_test_windows_come_from_real_runs_and_probes(tmp_path):
    results = tmp_path / "results"
    results.mkdir()
    (results / "2026-12-14.json").write_text(
        json.dumps({"started_at": "2026-12-14T16:53:09+00:00", "duration_seconds": 60})
    )
    (results / "probe-1.json").write_text(
        json.dumps(
            {
                "mode": "probe",
                "started_at": "2026-12-15T16:07:24+00:00",
                "finished_at": "2026-12-15T16:07:32+00:00",
            }
        )
    )
    (results / "real-1.json").write_text(
        json.dumps(
            {
                "mode": "real",
                "started_at": "2026-12-15T17:00:00+00:00",
                "duration_seconds": 60,
            }
        )
    )
    (results / "probe-0.json").write_text(
        json.dumps(
            {
                "mode": "probe",
                "asks": 0,
                "started_at": "2026-12-15T16:43:01+00:00",
                "finished_at": "2026-12-15T16:43:02+00:00",
            }
        )
    )
    (results / "real-spend.json").write_text(json.dumps({"runs": []}))
    (results / "broken.json").write_text("{no")
    windows = report.load_test_windows(results)
    margin = report.WINDOW_MARGIN
    assert windows == [
        (
            datetime(2026, 12, 15, 16, 7, 24, tzinfo=UTC) - margin,
            datetime(2026, 12, 15, 16, 7, 32, tzinfo=UTC) + margin,
        ),
        (
            datetime(2026, 12, 15, 17, 0, 0, tzinfo=UTC) - margin,
            datetime(2026, 12, 15, 17, 1, 0, tzinfo=UTC) + margin,
        ),
    ]
    assert report.load_test_windows(tmp_path / "missing") == []


def test_main_reads_windows_from_the_repository_results(env, tmp_path):
    results = tmp_path / "loadtest" / "results"
    results.mkdir(parents=True)
    (results / "probe-1.json").write_text(
        json.dumps(
            {
                "mode": "probe",
                "started_at": "2026-12-15T16:07:24+00:00",
                "finished_at": "2026-12-15T16:07:32+00:00",
            }
        )
    )
    fake = Fake(paged([origin_observations()]))
    code, output = run(env, fake, tmp_path)
    text = output.read_text(encoding="utf-8")
    assert code == 0
    assert "| 2026-12-15 | 1 | 4 | 1 | 3 | 1 |" in text
