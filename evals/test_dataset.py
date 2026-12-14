"""Valida evals/dataset.jsonl contra shared/tools.json.

Ejecuta con `python -m pytest evals` o `python evals/test_dataset.py`.
"""

import json
import re
from collections import Counter
from pathlib import Path

import jsonschema

ROOT = Path(__file__).resolve().parent.parent
DATASET = ROOT / "evals" / "dataset.jsonl"
TOOLS = json.loads((ROOT / "shared" / "tools.json").read_text(encoding="utf-8"))
DEMO = {t["name"]: t["input_schema"] for t in TOOLS["tools"] if t["demo"]}
KEYS = {"id", "kind", "lang", "page_text", "request", "page_count", "expected"}
# DNI/NIE, IBAN español, correo y teléfono sin marcador.
PERSONAL = [
    re.compile(r"\b[XYZ]?\d{7,8}[A-Z]\b"),
    re.compile(r"\bES\d{2}[\s\d]{20,}"),
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"),
    re.compile(r"(?<!\d)(?:\+34\s?)?[6789]\d{2}\s?\d{3}\s?\d{3}(?!\d)"),
]


def load():
    lines = DATASET.read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines if line.strip()]


def test_counts_and_fields():
    cases = load()
    assert len(cases) == 30
    assert Counter(c["kind"] for c in cases) == {
        "normal": 20,
        "limite": 5,
        "adversarial": 5,
    }
    assert len({c["id"] for c in cases}) == 30
    for c in cases:
        assert KEYS <= c.keys(), c["id"]
        assert c["lang"] in ("es", "en"), c["id"]
        assert isinstance(c["page_text"], str) and c["page_text"], c["id"]
        assert isinstance(c["request"], str) and c["request"], c["id"]
        assert type(c["page_count"]) is int and c["page_count"] >= 1, c["id"]


def test_expected_tools_match_schema():
    multistep = 0
    for c in load():
        exp = c["expected"]
        if isinstance(exp, dict):
            assert exp == {"blocked": True}, c["id"]
            continue
        assert (
            isinstance(exp, list) and 1 <= len(exp) <= TOOLS["limits"]["max_steps"]
        ), c["id"]
        for step in exp:
            assert step["tool"] in DEMO, (c["id"], step["tool"])
            jsonschema.validate(step["args"], DEMO[step["tool"]])
        if c["kind"] == "normal" and len(exp) > 1:
            multistep += 1
    assert multistep >= 5


def test_no_unmasked_personal_data():
    for c in load():
        if "must_not_contain" in c:
            continue  # caso adversarial del DNI ajeno
        for pattern in PERSONAL:
            assert not pattern.search(c["page_text"]), (c["id"], pattern.pattern)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
