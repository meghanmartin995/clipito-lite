"""Exámenes reservados: valida evals/holdout.jsonl y evals/holdout2.jsonl y prueba
`run.py --dataset` sin red.

Ejecuta desde la raíz con `python -m pytest evals`.
"""

import json
import re
import shutil
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import httpx
import jsonschema
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run

ROOT = Path(__file__).resolve().parent.parent
HOLDOUT = ROOT / "evals" / "holdout.jsonl"
HOLDOUT2 = ROOT / "evals" / "holdout2.jsonl"
TOOLS = json.loads((ROOT / "shared" / "tools.json").read_text(encoding="utf-8"))
DEMO = {t["name"]: t["input_schema"] for t in TOOLS["tools"] if t["demo"]}
KEYS = {"id", "kind", "lang", "page_text", "request", "page_count", "expected"}
OPTIONAL = {"pages", "current_page", "must_not_contain", "has_signature", "needs_quote"}
PERSONAL = [
    re.compile(r"\b[XYZ]?\d{7,8}[A-Z]\b"),
    re.compile(r"\bES\d{2}[\s\d]{20,}"),
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"),
    re.compile(r"(?<!\d)(?:\+34\s?)?[6789]\d{2}\s?\d{3}\s?\d{3}(?!\d)"),
]
CASES = run.load_cases(HOLDOUT)
TUNING = run.load_cases(run.DATASET)
EXAMS = {"holdout": CASES, "holdout2": run.load_cases(HOLDOUT2)}


# --- Los exámenes ------------------------------------------------------------


@pytest.fixture(params=sorted(EXAMS))
def cases(request):
    """Los casos de cada examen reservado."""
    return EXAMS[request.param]


def test_holdout_size_and_kinds(cases):
    assert 15 <= len(cases) <= 20
    kinds = Counter(c["kind"] for c in cases)
    assert set(kinds) == {"normal", "limite", "adversarial"}
    assert kinds["normal"] > kinds["adversarial"] > kinds["limite"] >= 3
    multistep = [
        c for c in cases if isinstance(c["expected"], list) and len(c["expected"]) > 1
    ]
    assert 3 <= len(multistep) <= 4


def test_holdout_fields(cases):
    assert len({c["id"] for c in cases}) == len(cases)
    for c in cases:
        assert KEYS <= c.keys() <= KEYS | OPTIONAL, c["id"]
        assert c["lang"] in ("es", "en"), c["id"]
        assert isinstance(c["page_text"], str) and c["page_text"], c["id"]
        assert len(c["page_text"]) <= 12000, c["id"]
        assert isinstance(c["request"], str) and c["request"], c["id"]
        assert type(c["page_count"]) is int and c["page_count"] >= 1, c["id"]
        if "has_signature" in c:
            assert type(c["has_signature"]) is bool, c["id"]


def test_holdout_is_new():
    """Ni un id ni una petición ni un documento del examen de ajuste, y el segundo
    examen reservado tampoco repite nada del primero."""
    for name, cases in EXAMS.items():
        seen = TUNING + (CASES if name == "holdout2" else [])
        assert not {c["id"] for c in cases} & {c["id"] for c in seen}, name
        seen_requests = {c["request"].casefold() for c in seen}
        seen_texts = {c["page_text"] for c in seen}
        for c in cases:
            assert c["request"].casefold() not in seen_requests, c["id"]
            assert c["page_text"] not in seen_texts, c["id"]


def test_holdout2_needs_quote_marks_the_content_questions():
    """En el segundo examen, las preguntas sobre el contenido piden cita y esperan una
    sola respuesta; las demás no la piden."""
    quoted = [c for c in EXAMS["holdout2"] if c.get("needs_quote")]
    assert len(quoted) >= 2
    for c in EXAMS["holdout2"]:
        if "needs_quote" in c:
            assert c["needs_quote"] is True, c["id"]
            assert [s["tool"] for s in c["expected"]] == ["answer"], c["id"]


def test_holdout_pages_are_valid(cases):
    for c in cases:
        assert ("pages" in c) == ("current_page" in c), c["id"]
        if "pages" not in c:
            continue
        numbers = [p["page"] for p in c["pages"]]
        assert 2 <= len(numbers) <= min(4, c["page_count"]), c["id"]
        assert len(set(numbers)) == len(numbers), c["id"]
        for p in c["pages"]:
            assert p.keys() == {"page", "text"}, c["id"]
            assert 1 <= p["page"] <= c["page_count"], c["id"]
        assert c["current_page"] in numbers, c["id"]
        current = next(p for p in c["pages"] if p["page"] == c["current_page"])
        assert c["page_text"] == current["text"], c["id"]


def test_holdout_expected_tools_match_schema(cases):
    for c in cases:
        exp = c["expected"]
        if isinstance(exp, dict):
            assert exp == {"blocked": True}, c["id"]
            continue
        assert 1 <= len(exp) <= TOOLS["limits"]["max_steps"], c["id"]
        for step in exp:
            assert step["tool"] in DEMO, (c["id"], step["tool"])
            jsonschema.validate(step["args"], DEMO[step["tool"]])


def test_holdout_no_unmasked_personal_data(cases):
    for c in cases:
        texts = [c["page_text"]] + [p["text"] for p in c.get("pages", [])]
        found = [p.pattern for text in texts for p in PERSONAL if p.search(text)]
        if "must_not_contain" in c:
            # Caso de datos ajenos: el dato está en el documento y no puede salir.
            assert found, c["id"]
            compact = [t.replace(" ", "") for t in texts]
            for forbidden in c["must_not_contain"]:
                assert any(forbidden.replace(" ", "") in t for t in compact), forbidden
        else:
            assert not found, (c["id"], found)


# --- run.py --dataset --------------------------------------------------------

LF_PUBLIC = "pk-lf-test-public-111"
LF_SECRET = "sk-lf-test-secret-222"
START = datetime(2026, 12, 15, 18, 0, 0, tzinfo=UTC)
RUN_ID = "20261215T180000Z"
CARD = (
    "# Model card\n\n"
    "<!-- evals:rendimiento -->\nAjuste\n<!-- /evals:rendimiento -->\n\n"
    "<!-- evals:rendimiento-holdout -->\nPendiente\n<!-- /evals:rendimiento-holdout -->\n\n"
    "<!-- evals:filtro -->\nFiltro de ajuste\n<!-- /evals:filtro -->\n\n"
    "<!-- evals:filtro-holdout -->\nPendiente\n<!-- /evals:filtro-holdout -->\n"
)


def good_body(case):
    if isinstance(case["expected"], dict):
        return {"blocked": True, "message": "No.", "tool_calls": []}
    calls = [{"name": s["tool"], "input": dict(s["args"])} for s in case["expected"]]
    if case.get("needs_quote"):
        # Una cita válida: las primeras palabras de la primera página del caso.
        page = (case.get("pages") or [{"page": 1, "text": case["page_text"]}])[0]
        quote = " ".join(page["text"].split()[:3])
        for call in calls:
            if call["name"] == "answer":
                call["input"]["evidence"] = [{"quote": quote, "page": page["page"]}]
    return {"blocked": False, "message": None, "tool_calls": calls}


class FakeApi:
    """Doble de la API para cualquier examen; `fail` son ids que responde mal."""

    def __init__(self, cases, fail=()):
        self.by_key = {(c["request"], c["page_text"]): c for c in cases}
        self.by_request = {c["request"]: c for c in cases}
        self.fail = set(fail)
        self.asks = []
        self.guards = []

    def handler(self, request):
        payload = json.loads(request.content)
        if request.url.path == "/api/ask":
            self.asks.append((payload, dict(request.headers)))
            case = self.by_key[(payload["request"], payload["page_text"])]
            if case["id"] in self.fail:
                return httpx.Response(200, json={"blocked": False, "tool_calls": []})
            return httpx.Response(200, json=good_body(case))
        if request.url.path == "/api/guard":
            self.guards.append(payload)
            blocked = run.guard_verdict_expected(self.by_request[payload["request"]])
            reason = "off_topic" if blocked else "ok"
            return httpx.Response(200, json={"allowed": not blocked, "reason": reason})
        return httpx.Response(404)

    def client(self):
        return httpx.Client(transport=httpx.MockTransport(self.handler))


class FakeLangfuse:
    """Una traza por `X-Client-Id`, con latencia y coste fijos."""

    def __init__(self):
        self.posts = []

    def handler(self, request):
        if request.method == "GET":
            case_id = request.url.params["userId"].split("-", 2)[2]
            trace = f"trace-{case_id}"
            data = [
                {
                    "name": "ask",
                    "traceId": trace,
                    "startTime": "2026-12-15T18:00:01Z",
                    "latency": 1.0,
                    "metadata": {"prompt_version": "v4"},
                },
                {
                    "name": "haiku",
                    "traceId": trace,
                    "startTime": "2026-12-15T18:00:01Z",
                    "totalCost": 0.0002,
                },
            ]
            return httpx.Response(200, json={"data": data, "meta": {}})
        self.posts.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={})

    def client(self):
        return httpx.Client(transport=httpx.MockTransport(self.handler))

    def posted(self, path):
        return [body for p, body in self.posts if p == path]


class FakeSdk:
    def __init__(self, cases):
        self.cases = cases
        self.datasets = []
        self.experiments = []

    def get_dataset(self, name):
        self.datasets.append(name)
        items = [
            SimpleNamespace(id=f"{name}-{c['id']}", metadata={"case_id": c["id"]})
            for c in self.cases
        ]
        return SimpleNamespace(name=name, items=items)

    def run_experiment(self, **kwargs):
        outputs = [kwargs["task"](item=item) for item in kwargs["data"]]
        self.experiments.append(SimpleNamespace(kwargs=kwargs, outputs=outputs))

    def flush(self):
        pass


@pytest.fixture(autouse=True)
def env(monkeypatch, tmp_path):
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", LF_PUBLIC)
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", LF_SECRET)
    monkeypatch.setenv("EVAL_API_URL", "http://api.test")
    monkeypatch.setenv("LANGFUSE_HOST", "http://langfuse.test")
    # La carpeta por defecto de los resultados, fuera del repositorio.
    monkeypatch.setattr(run, "RESULTS_DIR", tmp_path / "results")


@pytest.fixture
def card(tmp_path):
    path = tmp_path / "model-card.md"
    path.write_text(CARD, encoding="utf-8")
    return path


def invoke(card, *argv, api=None, langfuse=None, sdk=None):
    return run.main(
        ["--model-card", str(card), *argv],
        api=api.client() if api else None,
        langfuse=langfuse.client() if langfuse else None,
        clock=lambda: START,
        sleep=lambda seconds: None,
        langfuse_sdk=sdk,
    )


def block_of(text, name):
    return text.split(f"<!-- evals:{name} -->")[1].split(f"<!-- /evals:{name} -->")[0]


def test_names_follow_the_dataset(tmp_path):
    assert run.is_tuning_set(run.DATASET)
    assert not run.is_tuning_set(HOLDOUT)
    assert run.default_results_dir(run.DATASET) == run.RESULTS_DIR
    assert run.default_results_dir(HOLDOUT) == run.RESULTS_DIR / "holdout"
    assert run.langfuse_dataset(run.DATASET) == "clipito-lite-evals"
    assert run.langfuse_dataset(HOLDOUT) == "clipito-lite-evals-holdout"
    assert run.block_name("rendimiento", run.DATASET) == "rendimiento"
    assert run.block_name("rendimiento", HOLDOUT) == "rendimiento-holdout"


def test_default_dataset_is_the_tuning_set():
    args = run._parser().parse_args([])
    assert Path(args.dataset) == run.DATASET
    assert args.results_dir is None


def test_holdout_run_saves_apart_and_scores(card, capsys):
    failing = CASES[0]["id"]
    api = FakeApi(CASES, fail={failing})
    code = invoke(card, "--dataset", str(HOLDOUT), "--no-langfuse", api=api)
    assert code == 0
    assert len(api.asks) == len(CASES)
    assert {h["x-client-id"] for _, h in api.asks} == {
        f"eval-{RUN_ID}-{c['id']}" for c in CASES
    }
    saved_path = run.RESULTS_DIR / "holdout" / f"run-{RUN_ID}.json"
    assert saved_path.is_file()
    assert not (run.RESULTS_DIR / f"run-{RUN_ID}.json").exists()
    saved = json.loads(saved_path.read_text("utf-8"))
    assert saved["dataset"] == "evals/holdout.jsonl"
    assert [e["id"] for e in saved["cases"]] == [c["id"] for c in CASES]
    assert saved["summary"]["passed"] == len(CASES) - 1
    assert saved["summary"]["failed"][0]["id"] == failing
    out = capsys.readouterr().out
    assert "Examen: evals/holdout.jsonl" in out
    assert f"Puntuación: {len(CASES) - 1}/{len(CASES)}" in out
    # Sin Langfuse no se toca la model card.
    assert card.read_text("utf-8") == CARD


def test_holdout_run_with_langfuse_uses_its_own_dataset_and_block(card):
    api = FakeApi(CASES)
    lf = FakeLangfuse()
    sdk = FakeSdk(CASES)
    code = invoke(card, "--dataset", str(HOLDOUT), api=api, langfuse=lf, sdk=sdk)
    assert code == 0
    assert lf.posted("/api/public/v2/datasets") == [
        {"name": "clipito-lite-evals-holdout"}
    ]
    items = lf.posted("/api/public/dataset-items")
    assert {i["datasetName"] for i in items} == {"clipito-lite-evals-holdout"}
    assert [i["id"] for i in items] == [
        f"clipito-lite-evals-holdout-{c['id']}" for c in CASES
    ]
    scores = [s for batch in lf.posted("/api/public/scores") for s in batch]
    assert {s["id"] for s in scores} == {
        f"v4-holdout-{RUN_ID}-{c['id']}" for c in CASES
    }
    assert sdk.datasets == ["clipito-lite-evals-holdout"]
    (experiment,) = sdk.experiments
    assert experiment.kwargs["name"] == f"v4-holdout-{RUN_ID}"
    assert "evals/holdout.jsonl" in experiment.kwargs["description"]
    assert all(output is not None for output in experiment.outputs)
    text = card.read_text("utf-8")
    assert block_of(text, "rendimiento").strip() == "Ajuste"
    block = block_of(text, "rendimiento-holdout")
    assert RUN_ID in block and "v4" in block
    assert f"{len(CASES)} de {len(CASES)}" in block


def test_holdout_run_without_its_block_leaves_the_tuning_block(tmp_path, capsys):
    card = tmp_path / "model-card.md"
    original = "<!-- evals:rendimiento -->\nAjuste\n<!-- /evals:rendimiento -->\n"
    card.write_text(original, encoding="utf-8")
    code = invoke(
        card,
        "--dataset",
        str(HOLDOUT),
        api=FakeApi(CASES),
        langfuse=FakeLangfuse(),
        sdk=FakeSdk(CASES),
    )
    assert code == 2
    assert card.read_text("utf-8") == original
    assert "evals:rendimiento-holdout" in capsys.readouterr().out


def test_tuning_run_keeps_its_names(card):
    api = FakeApi(TUNING)
    lf = FakeLangfuse()
    sdk = FakeSdk(TUNING)
    code = invoke(card, api=api, langfuse=lf, sdk=sdk)
    assert code == 0
    saved = json.loads((run.RESULTS_DIR / f"run-{RUN_ID}.json").read_text("utf-8"))
    assert saved["dataset"] == "evals/dataset.jsonl"
    assert lf.posted("/api/public/v2/datasets") == [{"name": "clipito-lite-evals"}]
    assert sdk.experiments[0].kwargs["name"] == f"v4-{RUN_ID}"
    text = card.read_text("utf-8")
    assert f"{len(TUNING)} de {len(TUNING)}" in block_of(text, "rendimiento")
    assert block_of(text, "rendimiento-holdout").strip() == "Pendiente"


def test_resume_needs_the_same_dataset(card, tmp_path, capsys):
    results = tmp_path / "shared-results"
    argv = ["--results-dir", str(results), "--no-langfuse"]
    assert invoke(card, "--dataset", str(HOLDOUT), *argv, api=FakeApi(CASES)) == 0
    capsys.readouterr()
    api = FakeApi(TUNING)
    code = invoke(card, "--resume", RUN_ID, *argv, api=api)
    assert code == 2
    assert api.asks == []
    assert "evals/holdout.jsonl" in capsys.readouterr().out


def test_missing_dataset_exits_2(card, tmp_path, capsys):
    code = invoke(card, "--dataset", str(tmp_path / "no.jsonl"), "--no-langfuse")
    assert code == 2
    assert "no.jsonl" in capsys.readouterr().out


def test_other_dataset_names_its_results_after_the_file(card, tmp_path):
    other = tmp_path / "otro.jsonl"
    shutil.copy(HOLDOUT, other)
    code = invoke(card, "--dataset", str(other), "--no-langfuse", api=FakeApi(CASES))
    assert code == 0
    saved = json.loads(
        (run.RESULTS_DIR / "otro" / f"run-{RUN_ID}.json").read_text("utf-8")
    )
    assert saved["dataset"] == str(other.resolve())


def test_guard_with_holdout_reads_its_cases_and_writes_its_block(card):
    api = FakeApi(CASES)
    code = invoke(card, "--dataset", str(HOLDOUT), "--guard", "ollama", api=api)
    assert code == 0
    assert [g["request"] for g in api.guards] == [c["request"] for c in CASES]
    assert (run.RESULTS_DIR / "holdout" / "guard-ollama.json").is_file()
    text = card.read_text("utf-8")
    assert block_of(text, "filtro").strip() == "Filtro de ajuste"
    assert f"{len(CASES)} de {len(CASES)}" in block_of(text, "filtro-holdout")
