import json
import os

import httpx
import pytest

from api.guards.output import DEFAULT_TOOLS_JSON, _contract


def _ollama_up() -> bool:
    url = os.environ.get("OLLAMA_URL", "http://localhost:11434")
    try:
        return httpx.get(f"{url}/api/tags", timeout=1).status_code == 200
    except httpx.HTTPError:
        return False


@pytest.fixture
def requires_ollama():
    if not _ollama_up():
        pytest.skip("Ollama no responde")


@pytest.fixture
def no_ollama(monkeypatch):
    # Puerto cerrado: Ollama no está.
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:9")


@pytest.fixture
def tools_out_of_demo(tmp_path, monkeypatch):
    """Copia de shared/tools.json con `translate` fuera de la demo: hoy todas las herramientas están en ella.

    TOOLS_JSON lleva la copia al guardrail de salida; los modelos la reciben con `tools_path`.
    """
    data = json.loads(DEFAULT_TOOLS_JSON.read_text(encoding="utf-8"))
    for tool in data["tools"]:
        if tool["name"] == "translate":
            tool["demo"] = False
    path = tmp_path / "tools.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setenv("TOOLS_JSON", str(path))
    _contract.cache_clear()
    yield path
    _contract.cache_clear()


def pytest_configure(config):
    config.addinivalue_line("markers", "ollama: necesita Ollama en OLLAMA_URL")
