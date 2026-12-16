"""Tests de evals/cache_session.py sin red: el modelo es un doble.

Ejecuta desde la raíz con `python -m pytest evals`.
"""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cache_session

from api.ask.application import ModelReply
from api.ask.domain import compose_document

PREFIX = 3399


@pytest.fixture(autouse=True)
def rules_only_topic_filter(monkeypatch):
    """Sin red: el filtro de tema no llega a ningún Ollama, ni a uno local."""
    monkeypatch.setenv("OLLAMA_URL", cache_session.CLOSED_OLLAMA_URL)


class ReplayModel:
    """Doble de `ActionModel`: la primera vez escribe el documento y luego lo lee."""

    prompt_version = "v5"

    def __init__(self) -> None:
        self.seen: set[str] = set()
        self.calls: list[tuple[str, str, str]] = []

    def plan(self, request, page_text, page_count, has_signature=None, extra_text="", items=None, history=(), history_summary=""):
        self.calls.append((request, page_text, extra_text))
        document = 300 + len(page_text) // 3
        cached = page_text in self.seen
        self.seen.add(page_text)
        read = PREFIX + (document if cached else 0)
        write = 0 if cached else document
        cost = (30 * 0.10 + 100 * 0.50 + read * 0.01 + write * 0.125) / 1e6
        return ModelReply(
            tool_calls=[{"name": "answer", "input": {"text": "Sí."}}],
            input_tokens=30 + len(extra_text) // 3,
            output_tokens=100,
            cache_read_input_tokens=read,
            cache_creation_input_tokens=write,
            cost=cost,
            model="claude-haiku-5-5",
            prompt_version="v5",
        )


def test_cost_without_document_cache_prices_the_rest_as_input():
    cost = cache_session.cost_without_document_cache(30, 3399 + 500, 0, 100, 3399)
    assert cost == pytest.approx((3399 * 0.01 + 530 * 0.10 + 100 * 0.50) / 1e6)
    first = cache_session.cost_without_document_cache(30, 3399, 500, 100, 3399)
    assert first == pytest.approx(cost)


def test_web_route_sends_the_whole_text_and_pages_route_chooses():
    pages = cache_session.load_pages()
    web = cache_session.command("¿Cuánto es la renta?", "page_text", pages)
    assert web.page_text == compose_document(pages, cache_session.CURRENT_PAGE)
    assert web.pages_sent == ()
    chosen = cache_session.command("¿Cuánto es la renta?", "pages", pages)
    assert chosen.pages_sent == (1, 3)


def test_session_reads_the_document_from_cache_on_follow_ups():
    model = ReplayModel()
    calls, prefixes = cache_session.run_session(
        model, 0.01, cache_session.load_pages(), mark="t"
    )
    assert prefixes == {"page_text": PREFIX, "pages": PREFIX}
    assert [c.route for c in calls] == ["page_text"] * 4 + ["pages"] * 4
    web = calls[:4]
    assert web[0].cache_creation_input_tokens > 0
    assert all(c.cache_read_input_tokens > PREFIX for c in web[1:])
    assert all(c.cost < c.cost_without_document_cache for c in web[1:])
    summary = cache_session.summarize(calls, prefixes)
    assert summary["by_route"]["page_text"]["saving"] > 0
    assert summary["by_route"]["pages"]["follow_up_cache_read"] == [
        c.cache_read_input_tokens for c in calls[5:]
    ]
    # El recorrido con páginas manda la parte fija igual en las cuatro preguntas, con su marca.
    fixed = {page_text for _, page_text, _ in model.calls[4:]}
    assert len(fixed) == 1
    assert "Copia t-pages" in fixed.pop()
    assert "Copia t-page_text" in model.calls[0][1]


def test_cold_prompt_cache_leaves_the_comparison_unmeasured():
    class Cold(ReplayModel):
        def plan(self, *args, **kwargs):
            reply = super().plan(*args, **kwargs)
            if len(self.calls) == 1:
                return type(reply)(**{**reply.__dict__, "cache_read_input_tokens": 0})
            return reply

    calls, prefixes = cache_session.run_session(
        Cold(), 0.01, cache_session.load_pages()
    )
    assert prefixes["page_text"] is None
    assert calls[0].cost_without_document_cache is None
    summary = cache_session.summarize(calls, prefixes)
    assert summary["by_route"]["page_text"]["saving"] is None


def test_stops_before_the_spend_cap():
    with pytest.raises(cache_session.SpendCapReached) as cap:
        cache_session.run_session(
            ReplayModel(),
            cache_session.WORST_CALL_USD * 1.5,
            cache_session.load_pages(),
        )
    assert 0 < len(cap.value.calls) < 2 * len(cache_session.QUESTIONS)


def test_main_saves_what_it_did_when_it_stops(monkeypatch, tmp_path):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-key-555")
    monkeypatch.setattr(cache_session, "HaikuModel", lambda client: ReplayModel())
    monkeypatch.setattr(cache_session, "WORST_CALL_USD", 0.004)
    code = cache_session.main(
        ["--results-dir", str(tmp_path), "--max-spend-usd", "0.005"]
    )
    assert code == 1
    (path,) = tmp_path.glob("session-*.json")
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["stopped"] is True
    assert 0 < len(data["calls"]) < 2 * len(cache_session.QUESTIONS)


def test_main_needs_the_key(monkeypatch, tmp_path):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert cache_session.main(["--results-dir", str(tmp_path)]) == 2
    assert list(tmp_path.iterdir()) == []


def test_main_writes_the_session(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-key-444")
    monkeypatch.setenv("OLLAMA_URL", "http://localhost:11434")
    monkeypatch.setattr(cache_session, "HaikuModel", lambda client: ReplayModel())
    assert cache_session.main(["--results-dir", str(tmp_path)]) == 0
    (path,) = tmp_path.glob("session-*.json")
    data = json.loads(path.read_text(encoding="utf-8"))
    assert len(data["calls"]) == 8
    assert data["summary"]["by_route"]["pages"]["prefix_tokens"] == PREFIX
    out = capsys.readouterr().out
    assert "sk-ant" not in out and "sk-ant" not in path.read_text(encoding="utf-8")
    assert "| `pages` |" in out
    # El filtro de tema de la sesión decide solo con reglas, aunque el entorno traiga Ollama.
    assert cache_session.os.environ["OLLAMA_URL"] == cache_session.CLOSED_OLLAMA_URL
