import pytest


@pytest.fixture(autouse=True)
def no_langfuse_env(monkeypatch):
    # Ningún test usa las claves reales del entorno.
    for name in ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_HOST"):
        monkeypatch.delenv(name, raising=False)
