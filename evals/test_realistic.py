"""`evals/realistic.jsonl`: peticiones realistas de la caja (#169) y lo que `run.py` hace con ellas."""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

from evals import run

ROOT = Path(__file__).resolve().parent.parent
TOOLS = {
    t["name"]: t
    for t in json.loads((ROOT / "shared" / "tools.json").read_text(encoding="utf-8"))["tools"]
}
CASES = run.load_cases(run.REALISTIC)
ITEM_TYPES = {"signature", "initials", "stamp", "text", "date", "check", "cert"}


def _steps(expected):
    return [] if isinstance(expected, dict) else expected


def test_there_are_at_least_200_cases_with_unique_ids():
    assert len(CASES) >= 200
    assert len({case["id"] for case in CASES}) == len(CASES)


def test_the_common_requests_weigh_most():
    counts = Counter(case["category"] for case in CASES)
    common = ("fill", "sign", "date", "remove", "pages", "download", "send", "question")
    assert sum(counts[c] for c in common) > len(CASES) / 2
    assert counts["remove"] >= 20


def test_each_case_is_a_valid_request_with_known_tools():
    for case in CASES:
        assert case["kind"] in run.KINDS
        assert case["request"].strip()
        assert [p["page"] for p in case["pages"]] == list(range(1, case["page_count"] + 1))
        assert 1 <= case["current_page"] <= case["page_count"]
        for item in case["items"]:
            assert item["type"] in ITEM_TYPES
            assert 1 <= item["page"] <= case["page_count"]
        for expected in [case["expected"], *case.get("accept", [])]:
            if isinstance(expected, dict):
                assert expected == {"blocked": True}
                continue
            for step in _steps(expected):
                tool = TOOLS[step["tool"]]
                assert tool["demo"] is True
                props = tool["input_schema"].get("properties", {})
                assert set(step["args"]) <= set(props), (case["id"], step)


def test_run_sends_items_and_note():
    case = next(c for c in CASES if c.get("note"))
    body = run._case_input(case)
    assert body["items"] == case["items"] and body["note"] == case["note"]


def test_follow_ups_with_history_send_it():
    """#211: los casos de seguimiento llevan la conversación anterior y `run.py` la envía."""
    cases = [c for c in CASES if c.get("history")]
    assert len(cases) >= 12
    for case in cases:
        assert case["category"] == "followup"
        for turn in case["history"]:
            assert set(turn) == {"request", "result"} and turn["request"].strip()
        assert run._case_input(case)["history"] == case["history"]


def test_accept_lets_another_plan_pass():
    case = {
        "expected": [{"tool": "send", "args": {}}],
        "accept": [[{"tool": "ask_user", "args": {"window": "signer"}}]],
    }
    body = {"blocked": False, "tool_calls": [{"name": "ask_user", "input": {"window": "signer"}}]}
    assert run.score_case(case, 200, body) == (True, "")
    body["tool_calls"] = [{"name": "fill", "input": {}}]
    passed, reason = run.score_case(case, 200, body)
    assert not passed and "send" in reason


def test_a_quote_from_the_send_note_has_no_page():
    case = {"expected": [{"tool": "answer", "args": {}}], "needs_quote": True,
            "pages": [{"page": 1, "text": "Fdo. El cliente"}], "page_count": 1,
            "note": "Estado del envío a firmar de este documento:\nEzequiel aún no ha firmado."}
    body = {"blocked": False, "tool_calls": [{"name": "answer", "input": {
        "text": "No", "evidence": [{"quote": "Ezequiel aún no ha firmado", "page": None}]}}]}
    assert run.score_case(case, 200, body) == (True, "")


def test_summary_counts_by_category():
    entries = [
        {"id": "a", "kind": "normal", "category": "remove", "status": run.PASSED, "expected": [], "reason": ""},
        {"id": "b", "kind": "normal", "category": "remove", "status": run.FAILED, "expected": [], "reason": "x"},
    ]
    assert run.summarize(entries)["by_category"] == {"remove": {"passed": 1, "total": 2}}


def test_realistic_flag_picks_the_realistic_set(tmp_path, monkeypatch):
    monkeypatch.setattr(run, "REALISTIC", tmp_path / "missing.jsonl")
    assert run.main(["--realistic", "--no-langfuse"]) == run.EXIT_ERROR


def test_removes_are_compared_by_what_they_take_away():
    items = [{"type": "signature", "page": 1, "id": "k1"}, {"type": "date", "page": 1, "id": "k2"}]
    case = {
        "items": items,
        "expected": [
            {"tool": "remove_items", "args": {"type": "date"}},
            {"tool": "remove_items", "args": {"type": "signature"}},
        ],
    }
    one_call = {"blocked": False, "tool_calls": [
        {"name": "remove_items", "input": {"which": "ids", "ids": ["k1", "k2"]}}]}
    assert run.score_case(case, 200, one_call) == (True, "")
    only_sig = {"blocked": False, "tool_calls": [
        {"name": "remove_items", "input": {"which": "last"}}]}
    assert run.score_case(case, 200, only_sig)[0] is False
