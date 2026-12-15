import re
from pathlib import Path

API = Path(__file__).resolve().parents[1]


def _names(path: Path) -> dict[str, str]:
    found: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith(("#", "-r")):
            continue
        name = re.split(r"[\[=@ ]", line, maxsplit=1)[0].lower().replace("-", "_")
        found[name] = line
    return found


def test_runtime_requirements_include_guards_and_ask():
    runtime = _names(API / "requirements.txt")
    for name in (
        "pydantic",
        "httpx",
        "presidio_analyzer",
        "spacy",
        "es_core_news_sm",
        "anthropic",
        "langfuse",
        "cryptography",
        "psycopg",
        "python_multipart",
    ):
        assert name in runtime, name
    for name, line in runtime.items():
        assert "==" in line or "@ https://" in line, f"{name} sin versión exacta"


def test_guards_requirements_file_is_gone():
    assert not (API / "guards" / "requirements.txt").exists()


def test_dev_requirements_hold_tools_only():
    dev = _names(API / "requirements-dev.txt")
    assert {"pytest", "ruff", "import_linter"} <= set(dev)
    assert "httpx" not in dev
    for line in dev.values():
        assert "==" in line


def test_timestamp_libraries_go_where_they_belong():
    runtime = _names(API / "requirements.txt")
    dev = _names(API / "requirements-dev.txt")
    assert "asn1crypto" in runtime
    assert "pyhanko" not in runtime
    assert "pyhanko" in dev
    assert "asn1crypto" not in dev
