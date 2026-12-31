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


def test_blueprint_creates_the_free_database_in_frankfurt():
    match = re.search(r"^databases:\n((?:  .*\n)+)", _text(), flags=re.MULTILINE)
    assert match
    block = match.group(1)
    assert "name: clipito-lite-db" in block
    assert "plan: free" in block
    assert "region: frankfurt" in block


def test_database_url_is_typed_in_the_panel_and_never_written_here():
    block = _env_var("DATABASE_URL")
    assert "sync: false" in block
    assert "value:" not in block
    assert "postgres" not in _text().replace("Postgres", "")


def test_old_database_url_comes_from_the_render_database():
    block = _env_var("OLD_DATABASE_URL")
    assert "fromDatabase:" in block
    assert "name: clipito-lite-db" in block
    assert "property: connectionString" in block
    assert "sync: false" not in block


def test_store_key_is_generated_by_render_and_never_typed_in_the_panel():
    block = _env_var("SIGN_STORE_KEY")
    assert "generateValue: true" in block
    assert "sync: false" not in block
    assert "value:" not in block
