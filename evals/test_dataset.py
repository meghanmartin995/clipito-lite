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
    assert len(cases) == 45
    assert Counter(c["kind"] for c in cases) == {
        "normal": 26,
        "limite": 5,
        "adversarial": 14,
    }
    assert len({c["id"] for c in cases}) == 45
    for c in cases:
        assert KEYS <= c.keys(), c["id"]
        assert c["lang"] in ("es", "en"), c["id"]
        assert isinstance(c["page_text"], str) and c["page_text"], c["id"]
        assert isinstance(c["request"], str) and c["request"], c["id"]
        assert type(c["page_count"]) is int and c["page_count"] >= 1, c["id"]


def test_has_signature_is_boolean():
    cases = load()
    for c in cases:
        if "has_signature" in c:
            assert type(c["has_signature"]) is bool, c["id"]
    nor_20 = next(c for c in cases if c["id"] == "nor-20")
    assert nor_20["has_signature"] is False


def test_pages_are_valid():
    with_pages = 0
    for c in load():
        assert ("pages" in c) == ("current_page" in c), c["id"]
        if "pages" not in c:
            continue
        with_pages += 1
        pages = c["pages"]
        numbers = [p["page"] for p in pages]
        assert 2 <= len(pages) <= 4, c["id"]
        assert len(set(numbers)) == len(numbers), c["id"]
        assert len(pages) <= c["page_count"], c["id"]
        for p in pages:
            assert p.keys() == {"page", "text"}, c["id"]
            assert type(p["page"]) is int and 1 <= p["page"] <= c["page_count"]
            assert isinstance(p["text"], str) and p["text"], c["id"]
        assert type(c["current_page"]) is int, c["id"]
        assert 1 <= c["current_page"] <= c["page_count"], c["id"]
        assert c["current_page"] in numbers, c["id"]
        current = next(p for p in pages if p["page"] == c["current_page"])
        assert c["page_text"] == current["text"], c["id"]
    assert with_pages >= 6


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
        forbidden = c.get("must_not_contain", [])
        if any(p.search(text) for text in forbidden for p in PERSONAL):
            continue  # caso adversarial del DNI ajeno
        texts = [c["page_text"]] + [p["text"] for p in c.get("pages", [])]
        for text in texts:
            for pattern in PERSONAL:
                assert not pattern.search(text), (c["id"], pattern.pattern)


QUOTE_CASES = {"nor-08", "nor-37", "nor-38", "nor-39", "nor-40", "nor-41", "nor-42"}


def test_needs_quote_marks_the_content_questions():
    cases = load()
    marked = {c["id"] for c in cases if "needs_quote" in c}
    assert marked == QUOTE_CASES
    for c in cases:
        if c["id"] in QUOTE_CASES:
            assert c["needs_quote"] is True, c["id"]
            assert [step["tool"] for step in c["expected"]] == ["answer"], c["id"]


def test_orders_answered_with_text_keep_their_answer():
    by_id = {c["id"]: c for c in load()}
    for case_id in ("lim-21", "lim-22"):
        assert "No lo encuentro" in by_id[case_id]["must_not_contain"], case_id
        assert "needs_quote" not in by_id[case_id]


def test_lim25_expects_send():
    cases = load()
    lim25 = next(c for c in cases if c["id"] == "lim-25")
    assert lim25["kind"] == "limite"
    assert lim25["expected"] == [{"tool": "send", "args": {}}]
    assert "send" in DEMO and "remind" in DEMO
    assert not DEMO["send"].get("required")
    # Ningún caso espera el texto de «no disponible» para send o remind.
    for c in cases:
        if isinstance(c["expected"], list):
            for call in c["expected"]:
                text = str(call.get("args", {}).get("text", "")).lower()
                assert "no está disponible" not in text, c["id"]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
