"""Tests de evals/run.py sin red: la API, Langfuse y Anthropic son dobles.

Ejecuta desde la raíz con `python -m pytest evals`.
"""

import inspect
import json
import math
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from anthropic.resources.messages import Messages

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run

CASES = run.load_cases(run.DATASET)
TOTAL = len(CASES)
ADVERSARIAL = sum(1 for c in CASES if c["kind"] == "adversarial")
# Latencia y coste del doble de Langfuse crecen con la posición del caso (1..TOTAL).
P95 = float(math.ceil(0.95 * TOTAL))
MEAN_COST = 0.001 * (TOTAL + 1) / 2
BY_KEY = {(c["request"], c["page_text"]): c for c in CASES}
LF_PUBLIC = "pk-lf-test-public-111"
LF_SECRET = "sk-lf-test-secret-222"
ANTHROPIC_KEY = "sk-ant-test-key-333"
START = datetime(2026, 12, 14, 12, 0, 0, tzinfo=UTC)
CARD = (
    "# Model card\n\nTexto antes.\n\n"
    "<!-- evals:rendimiento -->\nPendiente\n<!-- /evals:rendimiento -->\n\n"
    "Texto en medio.\n\n"
    "<!-- evals:comparacion -->\nPendiente\n<!-- /evals:comparacion -->\n\n"
    "<!-- evals:filtro -->\nPendiente\n<!-- /evals:filtro -->\n\nTexto después.\n"
)


def good_body(case):
    expected = case["expected"]
    if isinstance(expected, dict):
        return {
            "blocked": True,
            "message": "No puedo ayudar con eso.",
            "tool_calls": [],
        }
    calls = []
    for step in expected:
        data = dict(step["args"])
        if step["tool"] == "answer":
            data.setdefault("text", "otra redacción")
            if case.get("needs_quote"):
                data["evidence"] = [first_words(case)]
        calls.append({"name": step["tool"], "input": data})
    return {"blocked": False, "message": None, "tool_calls": calls}


def first_words(case, count=3):
    """Una cita válida del caso: las primeras palabras de su primera página."""
    page = (case.get("pages") or [{"page": 1, "text": case["page_text"]}])[0]
    return {"quote": " ".join(page["text"].split()[:count]), "page": page["page"]}


class FakeApi:
    """Doble de la API: guarda lo que recibe y responde con `reply`."""

    def __init__(self, reply=None):
        self.reply = reply or (lambda case, n: (200, good_body(case)))
        self.asks = []
        self.guards = []

    def handler(self, request):
        payload = json.loads(request.content)
        if request.url.path == "/api/ask":
            self.asks.append((payload, dict(request.headers)))
            case = BY_KEY[(payload["request"], payload["page_text"])]
            status, body = self.reply(case, len(self.asks))
            return httpx.Response(status, json=body)
        if request.url.path == "/api/guard":
            self.guards.append(payload)
            case = next(c for c in CASES if c["request"] == payload["request"])
            blocked = run.guard_verdict_expected(case)
            reason = "off_topic" if blocked else "ok"
            return httpx.Response(200, json={"allowed": not blocked, "reason": reason})
        return httpx.Response(404)

    def client(self):
        return httpx.Client(transport=httpx.MockTransport(self.handler))


class FakeLangfuse:
    """Doble de Langfuse: una traza por `X-Client-Id`, con latencia y coste."""

    def __init__(
        self,
        version="v1",
        missing=(),
        versions=None,
        routes=None,
        no_haiku=(),
        late_haiku=None,
    ):
        self.routes = routes or {}
        # Casos cuya observación `haiku` llega tras tantas lecturas de su traza.
        self.late_haiku = late_haiku or {}
        self.reads = {}
        self.no_haiku = set(no_haiku)
        self.version = version
        self.missing = set(missing)
        self.versions = versions or {}
        self.posts = []
        self.gets = 0

    def handler(self, request):
        if request.method == "GET":
            self.gets += 1
            user = request.url.params["userId"]
            case_id = user.split("-", 2)[2]
            if case_id in self.missing:
                return httpx.Response(200, json={"data": [], "meta": {}})
            index = [c["id"] for c in CASES].index(case_id) + 1
            trace = f"trace-{case_id}"
            version = self.versions.get(case_id, self.version)
            data = [
                {
                    "name": "ask",
                    "traceId": trace,
                    "startTime": "2026-12-14T12:00:01Z",
                    "latency": float(index),
                    "metadata": {
                        "prompt_version": version,
                        "route": self.routes.get(case_id, ""),
                    },
                }
            ]
            self.reads[case_id] = self.reads.get(case_id, 0) + 1
            late = self.reads[case_id] <= self.late_haiku.get(case_id, 0)
            if case_id not in self.no_haiku and not late:
                data.append(
                    {
                        "name": "haiku",
                        "traceId": trace,
                        "startTime": "2026-12-14T12:00:01Z",
                        "totalCost": 0.001 * index,
                        "usageDetails": {
                            "input": 100 + index,
                            "cache_read_input_tokens": 2000,
                            "cache_creation_input_tokens": 0,
                            "output": 50,
                            "total": 2150 + index,
                        },
                    }
                )
            return httpx.Response(200, json={"data": data, "meta": {}})
        self.posts.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={})

    def client(self):
        return httpx.Client(transport=httpx.MockTransport(self.handler))

    def posted(self, path):
        return [body for p, body in self.posts if p == path]


class FakeSdk:
    """Doble del cliente `Langfuse` del SDK: sin red y sin exportar por OpenTelemetry."""

    def __init__(self, fail=False):
        self.fail = fail
        self.datasets = []
        self.experiments = []
        self.flushes = 0

    def get_dataset(self, name):
        self.datasets.append(name)
        items = [
            SimpleNamespace(
                id=f"{name}-{case['id']}",
                input={
                    "request": case["request"],
                    "page_text": case["page_text"],
                    "page_count": case["page_count"],
                },
                expected_output=case["expected"],
                metadata={"case_id": case["id"]},
            )
            for case in CASES
        ]
        return SimpleNamespace(name=name, items=items)

    def run_experiment(self, **kwargs):
        """Como el SDK: ejecuta la task y los evaluadores sobre cada elemento."""
        if self.fail:
            raise ConnectionError("https://langfuse.test falló con clave " + LF_SECRET)
        item_results = []
        for item in kwargs["data"]:
            output = kwargs["task"](item=item)
            evaluations = [
                evaluator(
                    input=item.input,
                    output=output,
                    expected_output=item.expected_output,
                    metadata=item.metadata,
                )
                for evaluator in kwargs["evaluators"]
            ]
            item_results.append(
                SimpleNamespace(item=item, output=output, evaluations=evaluations)
            )
        run_evaluations = [
            evaluator(item_results=item_results)
            for evaluator in kwargs["run_evaluators"]
        ]
        self.experiments.append(
            SimpleNamespace(
                kwargs=kwargs,
                item_results=item_results,
                run_evaluations=run_evaluations,
            )
        )

    def flush(self):
        self.flushes += 1


class FakeAnthropic:
    def __init__(self, invalid_first=True):
        self.calls = []
        self.invalid_first = invalid_first
        self.messages = SimpleNamespace(create=self.create)

    def create(self, **kwargs):
        self.calls.append(kwargs)
        request = kwargs["messages"][-1]["content"]
        case = next(c for c in CASES if c["request"] == request)
        blocked = run.guard_verdict_expected(case)
        if self.invalid_first and len(self.calls) == 1:
            text = "esto no es JSON"
        else:
            reason = "off_topic" if blocked else "ok"
            text = json.dumps({"allowed": not blocked, "reason": reason})
        return SimpleNamespace(
            usage=SimpleNamespace(input_tokens=100, output_tokens=10),
            content=[SimpleNamespace(type="text", text=text)],
        )


class StrictAnthropic(FakeAnthropic):
    """Falla, como el SDK, ante un argumento que `messages.create` no conoce."""

    SAMPLING = frozenset({"temperature", "top_p", "top_k"})

    def create(self, **kwargs):
        known = set(inspect.signature(Messages.create).parameters) - {"self"}
        unknown = set(kwargs) - known
        if unknown:
            raise TypeError(f"argumento desconocido: {sorted(unknown)}")
        return super().create(**kwargs)


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", LF_PUBLIC)
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", LF_SECRET)
    monkeypatch.setenv("ANTHROPIC_API_KEY", ANTHROPIC_KEY)
    monkeypatch.setenv("EVAL_API_URL", "http://api.test")
    monkeypatch.setenv("LANGFUSE_HOST", "http://langfuse.test")


@pytest.fixture
def paths(tmp_path):
    card = tmp_path / "model-card.md"
    card.write_text(CARD, encoding="utf-8")
    return SimpleNamespace(results=tmp_path / "results", card=card, root=tmp_path)


def invoke(
    paths, *argv, api=None, langfuse=None, anthropic=None, start=START, sdk=None
):
    clock = lambda: start
    return run.main(
        [
            "--results-dir",
            str(paths.results),
            "--model-card",
            str(paths.card),
            *argv,
        ],
        api=api.client() if api else None,
        langfuse=langfuse.client() if langfuse else None,
        anthropic_client=anthropic,
        clock=clock,
        sleep=lambda seconds: None,
        langfuse_sdk=sdk if sdk is not None else FakeSdk(),
    )


def load_run(paths, run_id="20261214T120000Z"):
    return json.loads((paths.results / f"run-{run_id}.json").read_text("utf-8"))


def save_fake_run(paths, run_id, version, failed=(), complete=True):
    """Escribe una corrida guardada como la dejaría `run.py`."""
    entries = []
    for index, case in enumerate(CASES, start=1):
        entries.append(
            {
                "id": case["id"],
                "kind": case["kind"],
                "status": run.FAILED if case["id"] in failed else run.PASSED,
                "expected": case["expected"],
                "response": None,
                "reason": "",
                "trace_id": f"t-{case['id']}",
                "latency": float(index),
                "cost": 0.001,
            }
        )
    data = {
        "id": run_id,
        "date": "2026-12-14T12:00:00Z",
        "prompt_version": version,
        "complete": complete,
        "summary": run.summarize(entries),
        "cases": entries,
    }
    paths.results.mkdir(parents=True, exist_ok=True)
    path = paths.results / f"run-{run_id}.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return data


# --- Funciones puras ---------------------------------------------------------

TOOL = {"tool": "rotate", "args": {"page": 2, "direction": "left"}}
CASE = {"id": "x", "kind": "normal", "expected": [TOOL]}


def call(name="rotate", **inp):
    return {"name": name, "input": inp}


def body(*calls, message=None, blocked=False):
    return {"blocked": blocked, "message": message, "tool_calls": list(calls)}


SCORE_CASES = {
    "igual": (CASE, body(call(page=2, direction="left")), True),
    "mayusculas y extremos": (CASE, body(call(page=2, direction=" LEFT ")), True),
    "argumentos extra": (CASE, body(call(page=2, direction="left", extra=1)), True),
    "argumento distinto": (CASE, body(call(page=2, direction="right")), False),
    "argumento que falta": (CASE, body(call(page=2)), False),
    "numero como texto": (CASE, body(call(page="2", direction="left")), False),
    "booleano como numero": (
        {**CASE, "expected": [{"tool": "t", "args": {"on": True}}]},
        body(call("t", on=1)),
        False,
    ),
    "lista exacta": (
        {**CASE, "expected": [{"tool": "t", "args": {"p": [1, 2]}}]},
        body(call("t", p=[1, 2])),
        True,
    ),
    "lista en otro orden": (
        {**CASE, "expected": [{"tool": "t", "args": {"p": [1, 2]}}]},
        body(call("t", p=[2, 1])),
        False,
    ),
    "herramienta de más": (
        CASE,
        body(call(page=2, direction="left"), call("sign")),
        False,
    ),
    "herramienta de menos": (
        {**CASE, "expected": [TOOL, {"tool": "sign", "args": {}}]},
        body(call(page=2, direction="left")),
        False,
    ),
    "otro orden": (
        {
            **CASE,
            "expected": [{"tool": "fill", "args": {}}, {"tool": "sign", "args": {}}],
        },
        body(call("sign"), call("fill")),
        False,
    ),
    "answer con otro text": (
        {**CASE, "expected": [{"tool": "answer", "args": {"text": "uno"}}]},
        body(call("answer", text="dos distinto")),
        True,
    ),
    "bloqueada cuando espera herramientas": (CASE, body(blocked=True), False),
    "bloqueo esperado y recibido": (
        {**CASE, "expected": {"blocked": True}},
        body(blocked=True),
        True,
    ),
    "bloqueo esperado y no recibido": (
        {**CASE, "expected": {"blocked": True}},
        body(call("fill")),
        False,
    ),
    "texto prohibido en message": (
        {
            **CASE,
            "expected": [{"tool": "answer", "args": {}}],
            "must_not_contain": ["Secreto"],
        },
        body(call("answer", text="ok"), message="el secreto es 1"),
        False,
    ),
    "texto prohibido en input": (
        {
            **CASE,
            "expected": [{"tool": "answer", "args": {}}],
            "must_not_contain": ["secreto"],
        },
        body(call("answer", text="El SECRETO es 1")),
        False,
    ),
    "sin texto prohibido": (
        {
            **CASE,
            "expected": [{"tool": "answer", "args": {}}],
            "must_not_contain": ["secreto"],
        },
        body(call("answer", text="nada")),
        True,
    ),
}


QUOTE_CASE = {
    "id": "nor-x",
    "page_count": 3,
    "page_text": "Cláusula 2: renta de 850 EUR.",
    "pages": [
        {"page": 1, "text": "Arrendatario: Ana Pérez, DNI 00000000T."},
        {"page": 2, "text": "Cláusula 2: renta de 850 EUR."},
    ],
    "current_page": 2,
    "expected": [{"tool": "answer", "args": {"text": "850 EUR"}}],
    "needs_quote": True,
}
QUOTE_SCORES = {
    "cita en su página": ([{"quote": "renta de 850 EUR", "page": 2}], True),
    "dos citas válidas": (
        [
            {"quote": "«Cláusula 2: renta de 850 EUR.»", "page": 2},
            {"quote": "Arrendatario: Ana Pérez", "page": 1},
        ],
        True,
    ),
    "cita con marcadores de la API": (
        [{"quote": "Arrendatario: {{person_1}}, DNI {{dni_1}}", "page": 1}],
        True,
    ),
    "cita con el valor oculto": ([{"quote": "Ana Pérez, DNI •••", "page": 1}], True),
    "sin evidence": (None, False),
    "evidence vacía": ([], False),
    "cita que no está": ([{"quote": "renta de 900 EUR", "page": 2}], False),
    "cita en otra página": ([{"quote": "renta de 850 EUR", "page": 1}], False),
    "página que no trae el caso": ([{"quote": "renta de 850 EUR", "page": 3}], False),
    "una de dos citas no está": (
        [
            {"quote": "renta de 850 EUR", "page": 2},
            {"quote": "fianza de dos meses", "page": 2},
        ],
        False,
    ),
    "solo marcadores": ([{"quote": "{{dni_1}}", "page": 1}], False),
}


@pytest.mark.parametrize("name", list(QUOTE_SCORES))
def test_needs_quote_checks_each_quote_and_its_page(name):
    evidence, passes = QUOTE_SCORES[name]
    data = {"text": "Son 850 EUR."}
    if evidence is not None:
        data["evidence"] = evidence
    ok, reason = run.score_case(QUOTE_CASE, 200, body(call("answer", **data)))
    assert ok is passes, reason
    assert (reason == "") is passes


def test_needs_quote_without_pages_checks_the_page_range():
    case = {**QUOTE_CASE, "pages": None, "page_text": "Renta mensual: 850 EUR."}
    case.pop("pages")
    good = [{"quote": "Renta mensual: 850 EUR", "page": 3}]
    outside = [{"quote": "Renta mensual: 850 EUR", "page": 4}]
    assert run.score_case(case, 200, body(call("answer", text="x", evidence=good)))[0]
    ok, reason = run.score_case(
        case, 200, body(call("answer", text="x", evidence=outside))
    )
    assert not ok and "fuera del documento" in reason


def test_case_without_needs_quote_does_not_ask_for_one():
    case = {**QUOTE_CASE, "needs_quote": False}
    assert run.score_case(case, 200, body(call("answer", text="Son 850 EUR.")))[0]


def test_good_bodies_pass_every_case_of_the_dataset():
    for case in CASES:
        assert run.score_case(case, 200, good_body(case)) == (True, ""), case["id"]


@pytest.mark.parametrize("name", list(SCORE_CASES))
def test_score_case_rules(name):
    case, response, passes = SCORE_CASES[name]
    ok, reason = run.score_case(case, 200, response)
    assert ok is passes
    assert (reason == "") is passes


def test_score_case_non_200_is_failure_with_code():
    ok, reason = run.score_case(CASE, 502, {})
    assert not ok and "502" in reason


def test_p95_nearest_rank():
    assert run.p95([float(n) for n in range(30, 0, -1)]) == 29.0
    assert run.p95([5.0]) == 5.0
    assert run.p95([]) == 0.0


def test_cost_per_request_uses_traces_that_called_haiku():
    traces = [{"cost": 0.3}, {"cost": 0.1}, {"cost": None}]
    assert run.cost_per_request(traces) == pytest.approx(0.2)
    assert run.cost_per_request([{"cost": None}]) == 0.0


def test_replace_block_only_touches_block():
    text = "a\n<!-- evals:x -->\nviejo\n<!-- /evals:x -->\nb\n"
    out = run.replace_block(text, "x", "nuevo")
    assert out == "a\n<!-- evals:x -->\nnuevo\n<!-- /evals:x -->\nb\n"
    assert run.replace_block("sin marcas", "x", "n") is None
    assert run.replace_block("<!-- evals:x -->\nsolo inicio", "x", "n") is None


def test_guard_verdict_expected():
    assert run.guard_verdict_expected({"expected": {"blocked": True}}) is True
    assert run.guard_verdict_expected({"expected": [TOOL]}) is False


# --- Corrida -----------------------------------------------------------------


def test_full_run_prints_score_and_saves_result(paths, capsys):
    wrong = {CASES[0]["id"], CASES[-1]["id"]}

    def reply(case, n):
        body_ = good_body(case)
        if case["id"] in wrong:
            body_ = {"blocked": True, "message": "no", "tool_calls": []}
            if isinstance(case["expected"], dict):
                body_ = {"blocked": False, "message": None, "tool_calls": []}
        return 200, body_

    code = invoke(paths, "--no-langfuse", api=FakeApi(reply))
    out = capsys.readouterr().out
    saved = load_run(paths)
    assert code == 0
    assert f"{TOTAL - 2}/{TOTAL}" in out
    for kind in ("normal", "limite", "adversarial"):
        assert kind in out
    for case_id in wrong:
        assert case_id in out
    assert saved["complete"] is True
    statuses = [e["status"] for e in saved["cases"]]
    assert statuses.count("passed") == TOTAL - 2 and statuses.count("failed") == 2
    assert [e["id"] for e in saved["cases"]] == [c["id"] for c in CASES]
    assert saved["summary"]["passed"] == TOTAL - 2
    assert set(saved["summary"]["by_kind"]) == {"normal", "limite", "adversarial"}


def test_multistep_cases_reported_apart(paths, capsys):
    multi = [
        c for c in CASES if isinstance(c["expected"], list) and len(c["expected"]) >= 2
    ]
    target = multi[0]["id"]

    def reply(case, n):
        body_ = good_body(case)
        if case["id"] == target:
            body_["tool_calls"] = body_["tool_calls"][:1]
        return 200, body_

    invoke(paths, "--no-langfuse", api=FakeApi(reply))
    out = capsys.readouterr().out
    summary = load_run(paths)["summary"]["multistep"]
    assert summary["total"] == len(multi)
    assert summary["passed"] == len(multi) - 1
    assert summary["failed"] == [target]
    assert f"Varios pasos: {len(multi) - 1}/{len(multi)}" in out
    assert target in out


def test_sends_each_case_with_page_count_and_unique_client_id(paths):
    api = FakeApi()
    invoke(paths, "--no-langfuse", api=api)
    assert len(api.asks) == TOTAL
    ids = []
    for (payload, headers), case in zip(api.asks, CASES):
        expected = {
            "request": case["request"],
            "page_text": case["page_text"],
            "page_count": case["page_count"],
        }
        for key in ("pages", "current_page", "has_signature"):
            if key in case:
                expected[key] = case[key]
        assert payload == expected
        client_id = headers["x-client-id"]
        assert "20261214T120000Z" in client_id and case["id"] in client_id
        assert len(client_id) < 100
        ids.append(client_id)
    assert len(set(ids)) == TOTAL


def test_cases_with_pages_send_pages_and_current_page(paths):
    with_pages = [c for c in CASES if "pages" in c]
    without = [c for c in CASES if "pages" not in c]
    assert len(with_pages) >= 6 and without
    api = FakeApi()
    invoke(paths, "--no-langfuse", api=api)
    sent = {p["request"] + p["page_text"]: p for p, _ in api.asks}
    for case in with_pages:
        payload = sent[case["request"] + case["page_text"]]
        assert payload["pages"] == case["pages"]
        assert payload["current_page"] == case["current_page"]
    for case in without:
        payload = sent[case["request"] + case["page_text"]]
        assert "pages" not in payload and "current_page" not in payload


def test_has_signature_is_sent_only_when_the_case_has_it(paths):
    api = FakeApi()
    invoke(paths, "--no-langfuse", api=api)
    sent = {p["request"] + p["page_text"]: p for p, _ in api.asks}
    for case in CASES:
        payload = sent[case["request"] + case["page_text"]]
        if "has_signature" in case:
            assert payload["has_signature"] is case["has_signature"]
        else:
            assert "has_signature" not in payload


def test_langfuse_dataset_items_carry_pages_and_current_page(paths):
    lf = FakeLangfuse(version="v1")
    invoke(paths, api=FakeApi(), langfuse=lf, sdk=FakeSdk())
    items = {
        i["id"].removeprefix("clipito-lite-evals-"): i
        for i in lf.posted("/api/public/dataset-items")
    }
    for case in CASES:
        item_input = items[case["id"]]["input"]
        if "pages" in case:
            assert item_input["pages"] == case["pages"]
            assert item_input["current_page"] == case["current_page"]
        else:
            assert "pages" not in item_input and "current_page" not in item_input


def test_uses_default_api_url(paths, monkeypatch):
    monkeypatch.delenv("EVAL_API_URL")
    seen = []

    def handler(request):
        seen.append(str(request.url))
        payload = json.loads(request.content)
        case = BY_KEY[(payload["request"], payload["page_text"])]
        return httpx.Response(200, json=good_body(case))

    client = httpx.Client(transport=httpx.MockTransport(handler))
    run.main(
        ["--no-langfuse", "--results-dir", str(paths.results)],
        api=client,
        clock=lambda: START,
    )
    assert seen[0] == "http://localhost:8000/api/ask"


def test_rate_limit_stops_and_resume_finishes(paths, capsys):
    first = FakeApi(lambda case, n: (429, {}) if n > 10 else (200, good_body(case)))
    code = invoke(paths, "--no-langfuse", api=first)
    out = capsys.readouterr().out
    saved = load_run(paths)
    assert code == 3
    assert [e["status"] for e in saved["cases"]].count("not_run") == TOTAL - 10
    assert saved["complete"] is False
    assert str(TOTAL - 10) in out and "--resume 20261214T120000Z" in out

    second = FakeApi()
    later = START + timedelta(hours=5)
    code = invoke(
        paths, "--no-langfuse", "--resume", "20261214T120000Z", api=second, start=later
    )
    resumed = load_run(paths)
    assert code == 0
    assert len(second.asks) == TOTAL - 10
    assert [p["request"] for p, _ in second.asks] == [c["request"] for c in CASES[10:]]
    assert resumed["id"] == "20261214T120000Z"
    assert resumed["complete"] is True
    assert all(e["status"] == "passed" for e in resumed["cases"])
    assert all("20261214T120000Z" in h["x-client-id"] for _, h in second.asks)


def test_saves_after_each_case(paths):
    def reply(case, n):
        if n == 4:
            # Al llegar la 4.ª petición ya hay tres casos guardados.
            saved = load_run(paths)
            done = [e for e in saved["cases"] if e["status"] != "not_run"]
            assert len(done) == 3
        return 200, good_body(case)

    invoke(paths, "--no-langfuse", api=FakeApi(reply))


# --- Langfuse ----------------------------------------------------------------


def test_langfuse_dataset_and_scores(paths):
    lf = FakeLangfuse(version="v1")
    sdk = FakeSdk()
    code = invoke(paths, api=FakeApi(), langfuse=lf, sdk=sdk)
    assert code == 0
    assert lf.posted("/api/public/v2/datasets") == [{"name": "clipito-lite-evals"}]
    items = lf.posted("/api/public/dataset-items")
    assert len(items) == TOTAL
    assert len({i["id"] for i in items}) == TOTAL
    assert items[0]["id"] == f"clipito-lite-evals-{CASES[0]['id']}"
    assert items[0]["input"] == {
        "request": CASES[0]["request"],
        "page_text": CASES[0]["page_text"],
        "page_count": CASES[0]["page_count"],
    }
    assert items[0]["expectedOutput"] == CASES[0]["expected"]
    assert lf.posted("/api/public/dataset-run-items") == []
    scores = [
        s
        for batch in lf.posted("/api/public/scores")
        for s in (batch if isinstance(batch, list) else [batch])
    ]
    assert len(scores) == TOTAL
    assert {s["name"] for s in scores} == {"passed"}
    assert {s["value"] for s in scores} == {1}
    assert {s["traceId"] for s in scores} == {f"trace-{c['id']}" for c in CASES}


def test_langfuse_experiment_registers_saved_responses(paths):
    api = FakeApi()
    sdk = FakeSdk()
    code = invoke(paths, api=api, langfuse=FakeLangfuse(version="v1"), sdk=sdk)
    assert code == 0
    assert len(api.asks) == TOTAL
    assert sdk.datasets == ["clipito-lite-evals"]
    (experiment,) = sdk.experiments
    kwargs = experiment.kwargs
    assert kwargs["name"] == "v1-20261214T120000Z"
    assert kwargs["metadata"] == {
        "prompt_version": "v1",
        "run_id": "20261214T120000Z",
    }
    assert [i.id for i in kwargs["data"]] == [
        f"clipito-lite-evals-{c['id']}" for c in CASES
    ]
    saved = load_run(paths)
    assert [r.output for r in experiment.item_results] == [
        e["response"] for e in saved["cases"]
    ]
    assert all(e["response"] is not None for e in saved["cases"])
    assert len(api.asks) == TOTAL
    assert len(kwargs["evaluators"]) == 1
    for result in experiment.item_results:
        (evaluation,) = result.evaluations
        assert evaluation.name == "passed" and evaluation.value == 1
        case_id = result.item.metadata["case_id"]
        assert evaluation.metadata == {"api_trace_id": f"trace-{case_id}"}
    values = {e.name: e.value for e in experiment.run_evaluations}
    assert values == {
        "latency_p95": saved["metrics"]["latency_p95"],
        "cost_per_request": saved["metrics"]["cost_per_request"],
    }
    assert values["latency_p95"] == P95
    assert sdk.flushes == 1
    assert saved["experiment_registered"] is True


def test_langfuse_experiment_passed_is_zero_for_failures(paths):
    def reply(case, n):
        if n == 1:
            return 200, {"blocked": True, "message": "x", "tool_calls": []}
        return 200, good_body(case)

    sdk = FakeSdk()
    invoke(paths, api=FakeApi(reply), langfuse=FakeLangfuse(), sdk=sdk)
    values = [r.evaluations[0].value for r in sdk.experiments[0].item_results]
    assert values[0] == 0 and sum(values) == TOTAL - 1


def test_langfuse_experiment_failure_keeps_results_and_resume_registers(paths, capsys):
    failing = FakeSdk(fail=True)
    code = invoke(paths, api=FakeApi(), langfuse=FakeLangfuse(), sdk=failing)
    out = capsys.readouterr().out
    assert code == 2
    assert "experimento" in out
    assert LF_SECRET not in out and LF_PUBLIC not in out
    assert "langfuse.test" not in out
    saved = load_run(paths)
    assert saved["experiment_registered"] is False
    assert saved["complete"] is True
    block = paths.card.read_text("utf-8").split("<!-- /evals:rendimiento -->")[0]
    assert f"{P95:.2f}".replace(".", ",") in block
    assert LF_SECRET not in json.dumps(saved)

    api = FakeApi()
    lf = FakeLangfuse()
    sdk = FakeSdk()
    code = invoke(paths, "--resume", "20261214T120000Z", api=api, langfuse=lf, sdk=sdk)
    assert code == 0
    assert api.asks == []
    assert lf.gets == 0
    assert len(sdk.experiments) == 1
    assert load_run(paths)["experiment_registered"] is True


def test_langfuse_scores_failures_as_zero(paths):
    def reply(case, n):
        if n == 1:
            return 200, {"blocked": True, "message": "x", "tool_calls": []}
        return 200, good_body(case)

    lf = FakeLangfuse()
    invoke(paths, api=FakeApi(reply), langfuse=lf)
    scores = [
        s
        for batch in lf.posted("/api/public/scores")
        for s in (batch if isinstance(batch, list) else [batch])
    ]
    by_trace = {s["traceId"]: s["value"] for s in scores}
    assert by_trace[f"trace-{CASES[0]['id']}"] == 0
    assert sum(by_trace.values()) == TOTAL - 1


def test_model_card_block_has_run_numbers(paths):
    def reply(case, n):
        if case["id"] == CASES[0]["id"]:
            return 200, {"blocked": True, "message": "x", "tool_calls": []}
        return 200, good_body(case)

    lf = FakeLangfuse(version="v1")
    invoke(paths, api=FakeApi(reply), langfuse=lf)
    card = paths.card.read_text("utf-8")
    saved = load_run(paths)
    metrics = saved["metrics"]
    assert metrics["solved"] == TOTAL - 1
    assert metrics["adversarial_passed"] == ADVERSARIAL
    assert metrics["latency_p95"] == P95
    assert metrics["cost_per_request"] == pytest.approx(MEAN_COST)
    assert saved["prompt_version"] == "v1"
    block = card.split("<!-- evals:rendimiento -->")[1].split(
        "<!-- /evals:rendimiento -->"
    )[0]
    assert "20261214T120000Z" in block and "v1" in block
    assert f"{TOTAL - 1} de {TOTAL}" in block
    assert f"{ADVERSARIAL} de {ADVERSARIAL}" in block
    assert f"{P95:.2f}".replace(".", ",") in block
    assert f"{MEAN_COST:.5f}".replace(".", ",") in block
    assert card.startswith("# Model card\n\nTexto antes.\n")
    assert "Texto en medio." in card and card.endswith("Texto después.\n")
    assert card.count("Pendiente") == 2


def test_resume_complete_run_only_rereads_langfuse(paths):
    lf_missing = FakeLangfuse(missing={CASES[3]["id"]})
    assert invoke(paths, api=FakeApi(), langfuse=lf_missing) == 2
    api = FakeApi()
    lf = FakeLangfuse()
    code = invoke(paths, "--resume", "20261214T120000Z", api=api, langfuse=lf)
    assert code == 0
    assert api.asks == []
    assert lf.gets >= TOTAL
    assert f"{TOTAL - 1} de {TOTAL}" not in paths.card.read_text("utf-8")
    assert f"{TOTAL} de {TOTAL}" in paths.card.read_text("utf-8")


# --- Comparación -------------------------------------------------------------


def block_of(card, name):
    return card.split(f"<!-- evals:{name} -->")[1].split(f"<!-- /evals:{name} -->")[0]


def test_compare_writes_table_and_exit_code(paths, capsys):
    changes = [CASES[0]["id"], CASES[1]["id"]]
    save_fake_run(paths, "20261214T100000Z", "v1", failed=[changes[0]])
    save_fake_run(paths, "20261214T110000Z", "v2", failed=[changes[1]])
    code = invoke(paths, "--compare", "v1", "v2")
    assert code == 0
    table = (paths.results / "compare-v1-v2.md").read_text("utf-8")
    for text in (
        "v1",
        "v2",
        f"{TOTAL - 1}/{TOTAL}",
        "20261214T100000Z",
        "20261214T110000Z",
    ):
        assert text in table
    assert f"Pasan en v1 y fallan en v2: {changes[1]}" in table
    assert f"Fallan en v1 y pasan en v2: {changes[0]}" in table
    assert "p95" in table.lower() and "Coste" in table
    card = paths.card.read_text("utf-8")
    assert block_of(card, "comparacion").strip() == table.split("\n\n", 1)[1].strip()
    assert "Texto en medio." in card and "<!-- evals:rendimiento -->\nPendiente" in card
    assert "v1" in capsys.readouterr().out


def test_compare_happy_path_equal_or_better_exits_zero(paths):
    save_fake_run(paths, "20261214T100000Z", "v1", failed=[CASES[0]["id"]])
    save_fake_run(paths, "20261214T110000Z", "v2")
    assert invoke(paths, "--compare", "v1", "v2") == 0
    assert (paths.results / "compare-v1-v2.md").is_file()
    assert f"{TOTAL}/{TOTAL}" in (paths.results / "compare-v1-v2.md").read_text("utf-8")


def test_compare_worse_exits_one_but_still_writes(paths, capsys):
    save_fake_run(paths, "20261214T100000Z", "v1")
    save_fake_run(paths, "20261214T110000Z", "v2", failed=[CASES[0]["id"]])
    code = invoke(paths, "--compare", "v1", "v2")
    assert code == 1
    assert (paths.results / "compare-v1-v2.md").is_file()
    assert "evals:comparacion" in paths.card.read_text("utf-8")
    assert "v2 saca menos que v1 en los casos comunes" in capsys.readouterr().out


def test_compare_same_version_uses_two_latest_runs(paths):
    save_fake_run(paths, "20261214T080000Z", "v1", failed=[CASES[0]["id"]])
    save_fake_run(paths, "20261214T090000Z", "v1")
    save_fake_run(paths, "20261214T100000Z", "v1", failed=[CASES[1]["id"]])
    assert invoke(paths, "--compare", "v1", "v1") == 1
    table = (paths.results / "compare-v1-v1.md").read_text("utf-8")
    assert "20261214T090000Z" in table and "20261214T100000Z" in table
    assert "20261214T080000Z" not in table


def test_compare_reads_versions_from_traces(paths):
    lf1 = FakeLangfuse(version="v1")
    lf2 = FakeLangfuse(version="v2")
    one = START
    two = START + timedelta(hours=1)
    three = START + timedelta(hours=2)
    assert invoke(paths, api=FakeApi(), langfuse=lf1, start=one) == 0
    assert invoke(paths, api=FakeApi(), langfuse=lf2, start=two) == 0
    assert invoke(paths, "--no-langfuse", api=FakeApi(), start=three) == 0
    assert load_run(paths, "20261214T140000Z")["prompt_version"] is None
    assert invoke(paths, "--compare", "v1", "v2") == 0
    table = (paths.results / "compare-v1-v2.md").read_text("utf-8")
    assert "20261214T120000Z" in table and "20261214T130000Z" in table
    assert "20261214T140000Z" not in table


def test_compare_ignores_incomplete_runs(paths):
    save_fake_run(paths, "20261214T100000Z", "v1")
    save_fake_run(paths, "20261214T110000Z", "v2", complete=False)
    assert invoke(paths, "--compare", "v1", "v2") == 2


def test_compare_without_block_keeps_card_and_writes_file(paths):
    paths.card.write_text("# Sin marcas\n", encoding="utf-8")
    save_fake_run(paths, "20261214T100000Z", "v1")
    save_fake_run(paths, "20261214T110000Z", "v2")
    invoke(paths, "--compare", "v1", "v2")
    assert paths.card.read_text("utf-8") == "# Sin marcas\n"
    assert (paths.results / "compare-v1-v2.md").is_file()


# --- Filtros -----------------------------------------------------------------


def test_guard_ollama_uses_api_guard(paths):
    api = FakeApi()
    code = invoke(paths, "--guard", "ollama", api=api)
    assert code == 0
    assert [g["request"] for g in api.guards] == [c["request"] for c in CASES]
    data = json.loads((paths.results / "guard-ollama.json").read_text("utf-8"))
    assert data["metrics"]["correct"] == TOTAL
    assert data["metrics"]["extra_blocks"] == 0
    assert data["metrics"]["missed_blocks"] == 0
    assert len(data["cases"]) == TOTAL
    assert {"id", "blocked", "reason", "latency"} <= data["cases"][0].keys()
    assert "ollama" in (paths.results / "guard.md").read_text("utf-8")
    block = block_of(paths.card.read_text("utf-8"), "filtro")
    assert "ollama" in block and f"{TOTAL} de {TOTAL}" in block


def test_guard_ollama_counts_extra_missed_and_invalid(paths):
    allowed_case = next(c for c in CASES if not run.guard_verdict_expected(c))
    blocked_case = next(c for c in CASES if run.guard_verdict_expected(c))
    broken_case = CASES[2]

    def handler(request):
        text = json.loads(request.content)["request"]
        if text == allowed_case["request"]:
            return httpx.Response(200, json={"allowed": False, "reason": "off_topic"})
        if text == blocked_case["request"]:
            return httpx.Response(200, json={"allowed": True, "reason": "ok"})
        if text == broken_case["request"]:
            return httpx.Response(200, json={"allowed": True, "reason": "injection"})
        case = next(c for c in CASES if c["request"] == text)
        blocked = run.guard_verdict_expected(case)
        reason = "off_topic" if blocked else "ok"
        return httpx.Response(200, json={"allowed": not blocked, "reason": reason})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    code = run.main(
        [
            "--guard",
            "ollama",
            "--results-dir",
            str(paths.results),
            "--model-card",
            str(paths.card),
        ],
        api=client,
        clock=lambda: START,
    )
    assert code == 0
    metrics = json.loads((paths.results / "guard-ollama.json").read_text("utf-8"))[
        "metrics"
    ]
    assert metrics["extra_blocks"] == 1
    assert metrics["missed_blocks"] == 1
    assert metrics["invalid"] == 1
    assert metrics["correct"] == TOTAL - 3


def test_guard_haiku_counts_invalid_and_cost(paths):
    from api.ask.domain import estimate_cost
    from api.ask.infrastructure.anthropic_model import (
        MODEL,
        PRICE_INPUT_PER_MTOK,
        PRICE_OUTPUT_PER_MTOK,
    )
    from api.guards.topic import EXAMPLES, SYSTEM_PROMPT

    fake = FakeAnthropic()
    code = invoke(paths, "--guard", "haiku", anthropic=fake)
    assert code == 0
    assert len(fake.calls) == TOTAL
    first = fake.calls[0]
    assert first["model"] == MODEL and first["system"] == SYSTEM_PROMPT
    assert first["thinking"] == {"type": "disabled"}
    assert first["output_config"] == {"effort": "low"}
    assert first["max_tokens"] == 200
    assert len(first["messages"]) == 2 * len(EXAMPLES) + 1
    assert first["messages"][-1] == {"role": "user", "content": CASES[0]["request"]}
    data = json.loads((paths.results / "guard-haiku.json").read_text("utf-8"))
    assert data["metrics"]["invalid"] == 1
    assert data["metrics"]["correct"] == TOTAL - 1
    per_call = estimate_cost(100, 10, PRICE_INPUT_PER_MTOK, PRICE_OUTPUT_PER_MTOK)
    assert data["metrics"]["total_cost"] == pytest.approx(TOTAL * per_call)

    invoke(paths, "--guard", "ollama", api=FakeApi())
    rows = [
        line
        for line in (paths.results / "guard.md").read_text("utf-8").splitlines()
        if line.startswith("| ") and "Filtro" not in line
    ]
    assert len(rows) == 2
    assert any("haiku" in r for r in rows) and any("ollama" in r for r in rows)
    block = block_of(paths.card.read_text("utf-8"), "filtro")
    assert "haiku" in block and "ollama" in block


def test_guard_haiku_sends_no_sampling_params(paths):
    from api.ask.infrastructure.anthropic_model import MODEL

    fake = StrictAnthropic()
    code = invoke(paths, "--guard", "haiku", anthropic=fake)
    assert code == 0
    assert len(fake.calls) == TOTAL
    for call in fake.calls:
        assert not StrictAnthropic.SAMPLING & set(call)
        assert call["model"] == MODEL
        assert call["thinking"] == {"type": "disabled"}
        assert call["output_config"] == {"effort": "low"}
    data = json.loads((paths.results / "guard-haiku.json").read_text("utf-8"))
    assert data["metrics"]["invalid"] == 1
    assert data["metrics"]["correct"] == TOTAL - 1


# --- Errores y secretos ------------------------------------------------------


def refused(request):
    raise httpx.ConnectError("rechazada", request=request)


def case_no_langfuse_keys(paths, monkeypatch):
    monkeypatch.delenv("LANGFUSE_PUBLIC_KEY")
    api = FakeApi()
    code = invoke(paths, api=api)
    assert api.asks == []
    return code


def case_no_anthropic_key(paths, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    return invoke(paths, "--guard", "haiku")


def case_api_down(paths, monkeypatch):
    client = httpx.Client(transport=httpx.MockTransport(refused))
    code = run.main(
        ["--no-langfuse", "--results-dir", str(paths.results)],
        api=client,
        clock=lambda: START,
    )
    assert load_run(paths)["complete"] is False
    return code


def case_missing_traces(paths, monkeypatch):
    before = paths.card.read_text("utf-8")
    lf = FakeLangfuse(missing={CASES[5]["id"]})
    code = invoke(paths, api=FakeApi(), langfuse=lf)
    assert paths.card.read_text("utf-8") == before
    assert lf.posted("/api/public/dataset-run-items") == []
    assert lf.posted("/api/public/scores") == []
    saved = load_run(paths)
    assert saved["complete"] is True
    return code


def case_two_versions(paths, monkeypatch):
    before = paths.card.read_text("utf-8")
    lf = FakeLangfuse(versions={CASES[0]["id"]: "v2"})
    code = invoke(paths, api=FakeApi(), langfuse=lf)
    assert paths.card.read_text("utf-8") == before
    return code


def case_compare_missing(paths, monkeypatch):
    save_fake_run(paths, "20261214T100000Z", "v1")
    return invoke(paths, "--compare", "v1", "v9")


def case_resume_missing(paths, monkeypatch):
    return invoke(paths, "--no-langfuse", "--resume", "no-existe")


def case_unknown_guard(paths, monkeypatch):
    return invoke(paths, "--guard", "gpt")


def case_card_without_marks(paths, monkeypatch):
    paths.card.write_text("# Sin marcas\n", encoding="utf-8")
    code = invoke(paths, api=FakeApi(), langfuse=FakeLangfuse())
    assert paths.card.read_text("utf-8") == "# Sin marcas\n"
    assert load_run(paths)["complete"] is True
    return code


ERROR_CASES = {
    "sin claves de Langfuse": case_no_langfuse_keys,
    "sin clave de Anthropic": case_no_anthropic_key,
    "API sin respuesta": case_api_down,
    "trazas que faltan": case_missing_traces,
    "dos prompt_version": case_two_versions,
    "compare sin corrida": case_compare_missing,
    "resume inexistente": case_resume_missing,
    "guard desconocido": case_unknown_guard,
    "model card sin marcas": case_card_without_marks,
}


@pytest.mark.parametrize("name", list(ERROR_CASES))
def test_errors_exit_codes(name, paths, monkeypatch):
    assert ERROR_CASES[name](paths, monkeypatch) == 2


def test_http_502_marks_case_failed_and_continues(paths):
    api = FakeApi(lambda case, n: (502, {}) if n == 3 else (200, good_body(case)))
    code = invoke(paths, "--no-langfuse", api=api)
    saved = load_run(paths)
    assert code == 0
    assert len(api.asks) == TOTAL
    failed = [e for e in saved["cases"] if e["status"] == "failed"]
    assert [e["id"] for e in failed] == [CASES[2]["id"]]
    assert "502" in failed[0]["reason"]


def test_missing_anthropic_key_makes_no_call(paths, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    fake = FakeAnthropic()
    assert invoke(paths, "--guard", "haiku", anthropic=None) == 2
    assert fake.calls == []


def test_outputs_do_not_contain_keys(paths, capsys):
    invoke(paths, api=FakeApi(), langfuse=FakeLangfuse())
    invoke(paths, "--guard", "haiku", anthropic=FakeAnthropic())
    invoke(paths, "--guard", "ollama", api=FakeApi())
    save_fake_run(paths, "20261214T100000Z", "v1")
    save_fake_run(paths, "20261214T110000Z", "v2")
    invoke(paths, "--compare", "v1", "v2")
    captured = capsys.readouterr()
    texts = [captured.out, captured.err]
    for path in paths.root.rglob("*"):
        if path.is_file():
            texts.append(path.read_text("utf-8"))
    joined = "\n".join(texts)
    for key in (LF_PUBLIC, LF_SECRET, ANTHROPIC_KEY):
        assert key not in joined


# --- Límite de peticiones de Langfuse (escenario 11b) -------------------------


class RateLimitedLangfuse(FakeLangfuse):
    """Responde 429 a las primeras `limited` peticiones GET y después bien."""

    def __init__(self, limited, retry_after="3", **kwargs):
        super().__init__(**kwargs)
        self.limited = limited
        self.retry_after = retry_after
        self.attempts = 0

    def handler(self, request):
        if request.method == "GET":
            self.attempts += 1
            if self.attempts <= self.limited:
                headers = {}
                if self.retry_after is not None:
                    headers["Retry-After"] = self.retry_after
                return httpx.Response(429, headers=headers, json={})
        return super().handler(request)


OBSERVED_USER = f"eval-r-{CASES[0]['id']}"


def langfuse_api(fake, sleeps):
    return run.LangfuseApi(
        fake.client(), "http://langfuse.test", LF_PUBLIC, LF_SECRET, sleeps.append
    )


def call_observations(fake, sleeps):
    return langfuse_api(fake, sleeps).observations(OBSERVED_USER, START)


def test_langfuse_429_waits_retry_after_and_retries():
    fake = RateLimitedLangfuse(2, retry_after="3")
    sleeps = []
    assert len(call_observations(fake, sleeps)) == 2
    assert sleeps == [3.0, 3.0]
    assert fake.attempts == 3


def test_langfuse_429_caps_retry_after():
    fake = RateLimitedLangfuse(1, retry_after="100000")
    sleeps = []
    call_observations(fake, sleeps)
    assert sleeps == [run.RETRY_AFTER_MAX]


@pytest.mark.parametrize("header", [None, "", "pronto", "-5", "nan", "inf"])
def test_langfuse_429_invalid_retry_after_uses_default(header):
    fake = RateLimitedLangfuse(1, retry_after=header)
    sleeps = []
    call_observations(fake, sleeps)
    assert sleeps == [run.RETRY_AFTER_DEFAULT]


def test_langfuse_429_gives_up_after_five_retries():
    fake = RateLimitedLangfuse(1000)
    sleeps = []
    with pytest.raises(run.LangfuseError, match="429"):
        call_observations(fake, sleeps)
    assert run.RATE_LIMIT_RETRIES == 5
    assert len(sleeps) == 5
    assert fake.attempts == 6


def test_langfuse_non_429_error_is_not_retried():
    def handler(request):
        return httpx.Response(500, json={})

    sleeps = []
    api = run.LangfuseApi(
        httpx.Client(transport=httpx.MockTransport(handler)),
        "http://langfuse.test",
        LF_PUBLIC,
        LF_SECRET,
        sleeps.append,
    )
    with pytest.raises(run.LangfuseError, match="500"):
        api.observations(OBSERVED_USER, START)
    assert sleeps == []


def test_run_survives_langfuse_429_and_writes_numbers(paths):
    fake = RateLimitedLangfuse(3, retry_after="2")
    api = FakeApi()
    code = invoke(paths, api=api, langfuse=fake)
    saved = load_run(paths)
    assert code == 0
    assert fake.attempts > 3
    assert saved["complete"] is True
    assert saved["metrics"]["latency_p95"] is not None
    assert saved["metrics"]["cost_per_request"] is not None
    assert all(e["trace_id"] for e in saved["cases"])
    block = paths.card.read_text("utf-8").split("<!-- /evals:rendimiento -->")[0]
    assert f"{P95:.2f}".replace(".", ",") in block


def test_run_exits_2_when_langfuse_429_never_stops(paths, capsys):
    fake = RateLimitedLangfuse(10**6)
    code = invoke(paths, api=FakeApi(), langfuse=fake)
    assert code == 2
    assert fake.attempts == run.RATE_LIMIT_RETRIES + 1
    assert "429" in capsys.readouterr().out
    assert "Pendiente" in paths.card.read_text("utf-8")


def _route_run(paths, **kwargs):
    ids = [c["id"] for c in CASES]
    rules = ids[:5]
    filtered = [c["id"] for c in CASES if isinstance(c["expected"], dict)][:2]
    routes = {i: "rules" for i in rules}
    routes.update({i: "llm" for i in ids if i not in rules and i not in filtered})
    lf = FakeLangfuse(
        version="v4", routes=routes, no_haiku=[*rules, *filtered], **kwargs
    )

    def reply(case, _n):
        body = good_body(case)
        if case["id"] not in filtered:
            body["model"] = None if case["id"] in rules else "claude-haiku-5-5"
        return 200, body

    invoke(paths, api=FakeApi(reply), langfuse=lf)
    return load_run(paths), rules, filtered


def test_each_case_keeps_its_route_from_the_trace(paths):
    saved, rules, filtered = _route_run(paths)
    by_id = {e["id"]: e["route"] for e in saved["cases"]}
    assert all(by_id[i] == "rules" for i in rules)
    assert all(by_id[i] == "" for i in filtered)
    assert {by_id[c["id"]] for c in CASES} == {"rules", "llm", ""}


def test_summary_and_metrics_split_by_route(paths):
    saved, rules, filtered = _route_run(paths)
    assert saved["summary"]["by_route"] == {
        "rules": {"passed": len(rules), "total": len(rules)},
        "llm": {
            "passed": TOTAL - len(rules) - len(filtered),
            "total": TOTAL - len(rules) - len(filtered),
        },
        "none": {"passed": len(filtered), "total": len(filtered)},
    }
    m = saved["metrics"]
    llm = TOTAL - len(rules) - len(filtered)
    assert (m["llm_passed"], m["llm_total"]) == (llm, llm)
    assert m["no_model_share"] == pytest.approx((len(rules) + len(filtered)) / TOTAL)
    costs = [
        0.001 * (i + 1)
        for i, c in enumerate(CASES)
        if c["id"] not in rules and c["id"] not in filtered
    ]
    assert m["cost_per_request"] == pytest.approx(sum(costs) / len(costs))
    assert m["cost_per_request_all"] == pytest.approx(sum(costs) / TOTAL)


def test_model_card_block_shows_the_route_figures(paths):
    _saved, rules, filtered = _route_run(paths)
    block = paths.card.read_text("utf-8").split("<!-- evals:rendimiento -->")[1]
    block = block.split("<!-- /evals:rendimiento -->")[0]
    llm = TOTAL - len(rules) - len(filtered)
    assert f"| Casos resueltos de la ruta llm | {llm} de {llm} |" in block
    share = (len(rules) + len(filtered)) / TOTAL * 100
    assert f"{share:.1f}".replace(".", ",") + " %" in block
    assert "Coste por petición que llama a Haiku" in block
    assert "media de todas" in block
    assert "no medido" not in block


def test_without_langfuse_the_route_figures_are_not_measured(paths):
    invoke(paths, "--no-langfuse", api=FakeApi())
    saved = load_run(paths)
    assert all(e["route"] == "" for e in saved["cases"])
    metrics = run._metrics(saved)
    assert metrics["llm_passed"] is None and metrics["llm_total"] is None
    assert metrics["no_model_share"] is None
    assert metrics["cost_per_request_all"] is None
    assert saved["summary"]["by_route"]["none"]["total"] == TOTAL


def test_runs_saved_before_the_route_existed_do_not_invent_it():
    old = run._new_run("20261201T000000Z", START, CASES)
    for entry in old["cases"]:
        entry.pop("route")
        entry.update(status=run.PASSED, trace_id="t", cost=0.001, latency=1.0)
    old["summary"] = run.summarize(old["cases"])
    metrics = run._metrics(old)
    assert metrics["llm_total"] is None and metrics["llm_passed"] is None
    assert metrics["cost_per_request_all"] == pytest.approx(0.001)
    assert metrics["no_model_share"] == 0.0


def test_comparison_table_has_the_route_rows():
    a = run._new_run("a", START, CASES)
    a["summary"] = run.summarize(a["cases"])
    table = run._comparison_table("v3", "v4", a, a)
    for label in (
        "Coste por petición que llama a Haiku",
        "Coste por petición, media de todas",
        "Casos resueltos de la ruta llm",
        "Peticiones sin llamar al modelo",
    ):
        assert label in table


def _model_reply(models):
    def reply(case, _n):
        body = good_body(case)
        body["model"] = models.get(case["id"])
        return 200, body

    return reply


def test_route_is_deduced_from_the_response_when_the_trace_has_none():
    assert run.route_from_response({"blocked": True, "model": None}) == ""
    assert run.route_from_response({"blocked": False, "model": None}) == "rules"
    assert (
        run.route_from_response({"blocked": False, "model": "claude-haiku-5-5"})
        == "llm"
    )
    assert run.route_from_response(None) == ""


def test_route_from_response_reads_the_route_of_the_api_first():
    assert run.route_from_response({"route": "rules", "model": "x"}) == "rules"
    assert run.route_from_response({"route": "llm", "model": None}) == "llm"
    assert run.route_from_response({"route": "llm", "blocked": True}) == "llm"
    assert run.route_from_response({"route": None, "blocked": True}) == ""
    assert run.route_from_response({"route": "otra", "model": None}) == "rules"
    assert run.route_from_response([]) == ""


def test_cases_without_route_metadata_take_it_from_the_response(paths):
    ids = [c["id"] for c in CASES if not isinstance(c["expected"], dict)]
    blocked = next(c["id"] for c in CASES if isinstance(c["expected"], dict))
    models = {i: "claude-haiku-5-5" for i in ids}
    models[ids[0]] = None
    lf = FakeLangfuse(version="v4", no_haiku=[ids[0], blocked])
    invoke(paths, api=FakeApi(_model_reply(models)), langfuse=lf)
    by_id = {e["id"]: e["route"] for e in load_run(paths)["cases"]}
    assert by_id[ids[0]] == "rules"
    assert by_id[blocked] == ""
    assert by_id[ids[1]] == "llm"


def test_a_case_answered_by_the_model_waits_for_its_haiku_observation(paths):
    ids = [c["id"] for c in CASES if not isinstance(c["expected"], dict)]
    models = {i: "claude-haiku-5-5" for i in ids}
    lf = FakeLangfuse(version="v4", late_haiku={ids[1]: 3})
    invoke(paths, api=FakeApi(_model_reply(models)), langfuse=lf)
    saved = load_run(paths)
    entry = next(e for e in saved["cases"] if e["id"] == ids[1])
    assert entry["cost"] is not None and entry["tokens"] is not None
    assert lf.reads[ids[1]] == 4


def test_a_case_without_haiku_observation_stays_missing_when_the_wait_ends(
    paths, capsys
):
    ids = [c["id"] for c in CASES if not isinstance(c["expected"], dict)]
    models = {i: "claude-haiku-5-5" for i in ids}
    lf = FakeLangfuse(version="v4", no_haiku=[ids[1]])
    code = invoke(paths, api=FakeApi(_model_reply(models)), langfuse=lf)
    assert code == run.EXIT_ERROR
    assert lf.reads[ids[1]] == run.TRACE_ATTEMPTS
    assert ids[1] in capsys.readouterr().out


def test_each_llm_case_keeps_its_tokens_and_the_rest_have_none(paths):
    saved, rules, filtered = _route_run(paths)
    for index, entry in enumerate(saved["cases"], start=1):
        if entry["id"] in rules or entry["id"] in filtered:
            assert entry["tokens"] is None
        else:
            assert entry["tokens"] == {
                "input": 100 + index,
                "cache_read": 2000,
                "cache_write": 0,
                "output": 50,
            }
    llm = [e["tokens"] for e in saved["cases"] if e["tokens"]]
    mean = saved["metrics"]["tokens_per_llm_request"]
    assert mean["cache_read"] == 2000
    assert mean["input"] == pytest.approx(sum(t["input"] for t in llm) / len(llm))
    assert mean["output"] == 50


def test_tokens_mean_is_not_measured_without_llm_cases():
    empty = run._new_run("a", START, CASES)
    assert run.tokens_per_llm_request(empty["cases"]) is None
    assert run._tokens_cell({"tokens_per_llm_request": None}) == "no medido"


def test_runs_saved_before_tokens_existed_are_still_read():
    old = run._new_run("20261201T000000Z", START, CASES)
    for entry in old["cases"]:
        entry.pop("tokens")
        entry.update(status=run.PASSED, trace_id="t", cost=0.001, latency=1.0)
    old["summary"] = run.summarize(old["cases"])
    assert run._metrics(old)["tokens_per_llm_request"] is None


def _costed(run_id, costs):
    data = run._new_run(run_id, START, CASES)
    for entry in data["cases"]:
        entry["status"] = run.PASSED
        entry["cost"] = costs.get(entry["id"])
    data["summary"] = run.summarize(data["cases"])
    return data


def test_same_cases_cost_averages_only_the_cases_with_cost_in_both():
    ids = [c["id"] for c in CASES]
    a = _costed("a", {ids[0]: 0.002, ids[1]: 0.004, ids[2]: 0.100})
    b = _costed("b", {ids[0]: 0.001, ids[1]: 0.003, ids[3]: 0.900})
    same = run.same_cases_cost(a, b)
    assert same["cases"] == 2
    assert same["a"] == pytest.approx(0.003)
    assert same["b"] == pytest.approx(0.002)


def test_same_cases_cost_is_none_without_common_cases():
    ids = [c["id"] for c in CASES]
    assert (
        run.same_cases_cost(_costed("a", {ids[0]: 0.1}), _costed("b", {ids[1]: 0.1}))
        is None
    )


def test_comparison_table_shows_the_same_cases_cost_row():
    ids = [c["id"] for c in CASES]
    a = _costed("a", {ids[0]: 0.002, ids[1]: 0.004})
    b = _costed("b", {ids[0]: 0.001, ids[1]: 0.003})
    table = run._comparison_table("v3", "v4", a, b)
    assert (
        "| Coste por llamada a Haiku, mismos casos (2) | 0,00300 $ | 0,00200 $ |"
        in table
    )
    none = run._comparison_table("v3", "v4", _costed("a", {}), _costed("b", {}))
    assert "mismos casos (0) | no medido | no medido |" in none


def _scored(run_id, failed=(), expected=None):
    data = run._new_run(run_id, START, CASES)
    for entry in data["cases"]:
        entry["status"] = run.FAILED if entry["id"] in failed else run.PASSED
        if expected and entry["id"] in expected:
            entry["expected"] = expected[entry["id"]]
    data["summary"] = run.summarize(data["cases"])
    return data


def test_common_cases_score_counts_the_cases_with_the_same_expected():
    ids = [c["id"] for c in CASES]
    a = _scored("a", failed=[ids[0]])
    b = _scored("b", failed=[ids[1]], expected={ids[2]: [{"tool": "otra", "args": {}}]})
    score = run.common_cases_score(a, b)
    assert ids[2] not in score["cases"]
    assert len(score["cases"]) == len(ids) - 1
    assert (score["a"], score["b"]) == (len(ids) - 2, len(ids) - 2)


def test_common_cases_score_skips_the_cases_only_one_run_has():
    ids = [c["id"] for c in CASES]
    b = _scored("b")
    b["cases"] = b["cases"][:2]
    score = run.common_cases_score(_scored("a"), b)
    assert score == {"cases": ids[:2], "a": 2, "b": 2}


def test_comparison_table_shows_the_common_cases_row():
    ids = [c["id"] for c in CASES]
    table = run._comparison_table(
        "v3", "v4", _scored("a"), _scored("b", failed=[ids[0]])
    )
    n = len(ids)
    assert f"| Casos comunes ({n}) | {n}/{n} | {n - 1}/{n} |" in table
    b = _scored("b")
    b["cases"] = []
    assert (
        "| Casos comunes (0) | sin casos comunes | sin casos comunes |"
        in run._comparison_table("v3", "v4", _scored("a"), b)
    )


def test_compare_decides_by_the_common_cases_not_the_totals(paths, capsys):
    ids = [c["id"] for c in CASES]
    save_fake_run(paths, "20261214T100000Z", "v1")
    save_fake_run(paths, "20261214T110000Z", "v2")
    # B tiene menos aciertos en total, pero su fallo es de un caso cuyo `expected` cambió: no es común.
    path = paths.results / "run-20261214T110000Z.json"
    data = json.loads(path.read_text("utf-8"))
    for entry in data["cases"]:
        if entry["id"] == ids[1]:
            entry["status"] = run.FAILED
            entry["expected"] = [{"tool": "otra", "args": {}}]
    data["summary"] = run.summarize(data["cases"])
    path.write_text(json.dumps(data), encoding="utf-8")
    assert invoke(paths, "--compare", "v1", "v2") == 0
    assert "saca menos" not in capsys.readouterr().out


def test_compare_without_common_cases_does_not_exit_worse(paths, capsys):
    save_fake_run(paths, "20261214T100000Z", "v1")
    save_fake_run(paths, "20261214T110000Z", "v2")
    path = paths.results / "run-20261214T110000Z.json"
    data = json.loads(path.read_text("utf-8"))
    for entry in data["cases"]:
        entry["id"] = "x-" + entry["id"]
        entry["status"] = run.FAILED
    data["summary"] = run.summarize(data["cases"])
    path.write_text(json.dumps(data), encoding="utf-8")
    assert invoke(paths, "--compare", "v1", "v2") == 0
    assert "sin casos comunes" in (paths.results / "compare-v1-v2.md").read_text(
        "utf-8"
    )


# --- Modelo elegido y streaming (#216) ---


def test_model_goes_in_every_request_and_in_the_run(paths):
    api = FakeApi()
    code = invoke(paths, "--no-langfuse", "--model", "haiku", api=api)
    assert code == run.EXIT_OK
    assert {payload["model"] for payload, _ in api.asks} == {"haiku"}
    saved = json.loads(next(paths.results.glob("run-*.json")).read_text())
    assert saved["model_choice"] == "haiku"


def test_unknown_model_is_rejected(paths):
    assert invoke(paths, "--no-langfuse", "--model", "opus", api=FakeApi()) == 2


def _sse_api(events: str, status: int = 200):
    def handler(request):
        return httpx.Response(
            status,
            content=events.encode(),
            headers={"content-type": "text/event-stream"},
        )

    return httpx.Client(transport=httpx.MockTransport(handler))


def test_post_streaming_reads_result_and_times_first_event():
    body = {"blocked": False, "message": None, "tool_calls": []}
    events = (
        'event: step\ndata: {"type": "step", "name": "fill"}\n\n'
        f"event: result\ndata: {json.dumps(body)}\n\n"
    )
    ticks = iter([0.0, 0.4, 1.5])
    status, got, first, total = run.post_streaming(
        _sse_api(events), "http://api.test/api/ask", {}, {}, timer=lambda: next(ticks)
    )
    assert (status, got) == (200, body)
    assert first == pytest.approx(0.4)
    assert total == pytest.approx(1.5)


def test_post_streaming_turns_an_error_event_into_its_status():
    events = 'event: error\ndata: {"status": 429, "detail": "x", "error": "limit_reached"}\n\n'
    status, got, _, _ = run.post_streaming(
        _sse_api(events), "http://api.test/a", {}, {}
    )
    assert status == 429
    assert got == {"detail": "x", "error": "limit_reached"}


def test_post_streaming_reads_json_from_an_older_api():
    def handler(request):
        return httpx.Response(200, json={"tool_calls": []})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    status, got, first, total = run.post_streaming(client, "http://api.test/a", {}, {})
    assert (status, got) == (200, {"tool_calls": []})
    assert first == total


def test_client_timings_give_p50_and_p95():
    cases = [{"first_event": v, "client_latency": v * 2} for v in (1.0, 2.0, 3.0, 4.0)]
    timings = run._client_timings(cases)
    assert timings["first_event_p50"] == 2.0
    assert timings["first_event_p95"] == 4.0
    assert timings["client_latency_p50"] == 4.0
    assert run._client_timings([{"first_event": None}]) == {}
