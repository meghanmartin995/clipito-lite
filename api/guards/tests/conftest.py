import os

import httpx
import pytest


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


def pytest_configure(config):
    config.addinivalue_line("markers", "ollama: necesita Ollama en OLLAMA_URL")
