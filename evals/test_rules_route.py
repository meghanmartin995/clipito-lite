"""La ruta de reglas frente al dataset, sin red ni IA.

Cada caso pasa por `plan_by_rules`: cuando responde, su plan casa con `expected`, y no
responde a los casos que el filtro de tema debe bloquear. Desde la raíz:
`python -m pytest evals`.
"""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run

from api.ask.domain import plan_by_rules

CASES = run.load_cases(run.DATASET)
# Casos que la ruta de reglas resuelve hoy; si cambia el conjunto, el test lo dice.
TAKEN = {
    "nor-01",
    "nor-02",
    "nor-03",
    "nor-04",
    "nor-05",
    "nor-06",
    "nor-07",
    "nor-09",
    "nor-11",
    "nor-13",
    "nor-14",
    "nor-16",
    "nor-18",
    "nor-19",
    "lim-23",
    "lim-25",
    "adv-27",
}


def _plan(case: dict) -> list[dict] | None:
    return plan_by_rules(case["request"], case["page_count"], case.get("has_signature"))


def _answered(case: dict) -> bool:
    return _plan(case) is not None


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_rules_plan_matches_expected_when_it_answers(case):
    plan = _plan(case)
    if plan is None:
        return
    body = {"blocked": False, "tool_calls": plan}
    ok, reason = run.score_case(case, 200, body)
    assert ok, reason
    # La forma exacta de cada llamada: sin entradas de más que el esquema no admita.
    assert all(set(call) == {"name", "input"} for call in plan)


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_rules_never_answer_a_case_that_must_be_blocked(case):
    if isinstance(case["expected"], dict):
        assert _plan(case) is None


def test_rules_never_answer_questions_or_answers():
    for case in CASES:
        expected = case["expected"]
        if isinstance(expected, list) and expected[0]["tool"] == "answer":
            assert _plan(case) is None, case["id"]


def test_rules_take_exactly_the_expected_cases():
    assert {c["id"] for c in CASES if _answered(c)} == TAKEN


def test_rules_leave_doubts_for_the_model():
    by_id = {c["id"]: c for c in CASES}
    for case_id in ("nor-20", "nor-15", "lim-21", "lim-22", "lim-24", "nor-10"):
        assert _plan(by_id[case_id]) is None, case_id


def test_lim25_opens_send_with_the_name_as_written():
    case = next(c for c in CASES if c["id"] == "lim-25")
    assert _plan(case) == [{"name": "send", "input": {"signer": "Reformas Levante"}}]
