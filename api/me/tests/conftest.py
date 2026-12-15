import pytest


@pytest.fixture(autouse=True)
def no_external_env(monkeypatch):
    # Ningún test usa las claves reales del entorno ni una base de datos.
    for name in ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_HOST"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)
