import re
from pathlib import Path

BLUEPRINT = Path(__file__).resolve().parents[2] / "render.yaml"


def _text() -> str:
    return BLUEPRINT.read_text(encoding="utf-8")


def _env_var(key: str) -> str:
    """El bloque de una variable del servicio: de su `- key:` al siguiente."""
    match = re.search(rf"^      - key: {key}\n((?:        .*\n)+)", _text(), flags=re.MULTILINE)
    assert match, f"{key} no está en el servicio"
    return match.group(1)


def test_the_database_is_not_created_in_render():
    assert "databases:" not in _text()
    assert "fromDatabase" not in _text()


def test_database_url_is_typed_in_the_panel_and_never_written_here():
    block = _env_var("DATABASE_URL")
    assert "sync: false" in block
    assert "value:" not in block
    assert "postgres" not in _text().replace("Postgres", "")


def test_store_key_is_generated_by_render_and_never_typed_in_the_panel():
    block = _env_var("SIGN_STORE_KEY")
    assert "generateValue: true" in block
    assert "sync: false" not in block
    assert "value:" not in block
