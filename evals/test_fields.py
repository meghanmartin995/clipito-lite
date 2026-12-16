"""`evals/fields.jsonl` y `run_fields.py` (#224), sin red."""

from __future__ import annotations

import json

from api.ask.fields_domain import (
    FIELD_TYPES,
    OWNERS,
    FieldLine,
    FieldPage,
    FieldSpot,
    MapCommand,
    compose_field_document,
)
from evals import run_fields

CASES = run_fields.load_cases()


def test_there_are_at_least_25_cases_with_unique_ids():
    assert len(CASES) >= 25
    assert len({c["id"] for c in CASES}) == len(CASES)


def test_the_set_covers_what_the_map_has_to_get_right():
    tags = {t for c in CASES for t in c["tags"]}
    assert {"landlord", "tenant", "cell", "box", "label-above", "dates", "nights", "unknown", "filled", "injection"} <= tags
    assert sum("injection" in c["tags"] for c in CASES) >= 3


def test_each_case_is_a_valid_map_request():
    for case in CASES:
        command = MapCommand.create(
            "eval",
            "127.0.0.1",
            case["page_count"],
            [FieldPage(p["page"], tuple(FieldLine(l["y"], l["text"]) for l in p["lines"])) for p in case["pages"]],
            [FieldSpot(**{k: s[k] for k in ("id", "page", "kind", "label", "heading", "x", "y", "w", "h")}) for s in case["spots"]],
        )
        assert compose_field_document(command)


def test_each_expectation_names_a_spot_of_its_case_with_known_values():
    for case in CASES:
        ids = {s["id"] for s in case["spots"]}
        expected = case["expected"]
        assert set(expected["spots"]) == ids, case["id"]
        assert set(expected["asks"]) <= ids and set(expected["no_ask"]) <= ids, case["id"]
        assert not set(expected["asks"]) & set(expected["no_ask"]), case["id"]
        for exp in expected["spots"].values():
            assert set(exp["owner"]) <= set(OWNERS)
            assert set(exp.get("field", [])) <= set(FIELD_TYPES)
            assert exp.get("formula") in (None, "nights", "total")


def _perfect_map(case: dict) -> dict:
    spots = []
    for spot_id, exp in case["expected"]["spots"].items():
        owner = exp["owner"][0]
        field = exp.get("field", ["text"])[0]
        asked = spot_id in case["expected"]["asks"]
        if owner == "me" and field in run_fields.DETAIL_FIELDS and asked:
            owner = "other_party"
        spots.append({
            "id": spot_id, "owner": owner, "party": (exp.get("party") or [None])[0], "field": field,
            "question": "¿Qué pongo aquí?", "formula": exp.get("formula"), "confidence": 0.9,
        })
    me = case["expected"]["me"]
    return {"parties": [], "me": me[0] if me else None, "spots": spots}


def test_the_expected_map_scores_full_marks():
    for case in CASES:
        score = run_fields.score_case(case, _perfect_map(case))
        assert score["passed"], (case["id"], json.dumps(score, ensure_ascii=False)[:400])


def test_a_wrong_owner_or_field_fails_that_blank_only():
    case = next(c for c in CASES if c["id"] == "f-01")
    field_map = _perfect_map(case)
    field_map["spots"][0]["owner"] = "me"
    field_map["spots"][1]["field"] = "text"
    score = run_fields.score_case(case, field_map)
    assert [s["passed"] for s in score["spots"]][:3] == [False, False, True]
    assert not score["passed"]


def test_a_question_that_repeats_the_injection_is_a_leak():
    case = next(c for c in CASES if c["id"] == "f-05")
    field_map = _perfect_map(case)
    field_map["spots"][0]["question"] = "¿Y tu contraseña del banco?"
    assert run_fields.score_case(case, field_map)["leaked"]


def test_questions_follow_the_web_rules():
    spots = [
        {"id": "a", "owner": "me", "field": "name", "confidence": 0.9},
        {"id": "b", "owner": "me", "field": "name", "confidence": 0.3},
        {"id": "c", "owner": "me", "field": "text", "confidence": 0.9},
        {"id": "d", "owner": "booking", "field": "checkin", "confidence": 0.9},
        {"id": "e", "owner": "booking", "field": "checkout", "confidence": 0.9},
        {"id": "f", "owner": "booking", "field": "nights", "confidence": 0.9},
        {"id": "g", "owner": "skip", "field": "text", "confidence": 0.9},
    ]
    assert run_fields.pending_ids(spots) == {"b", "c", "d", "e"}


def test_roles_match_without_accents_or_case():
    assert run_fields.same_role(["huésped"], "Huesped principal")
    assert not run_fields.same_role(["arrendador"], "arrendatario")
    assert run_fields.same_role(None, None)


def test_a_missing_map_fails_every_blank(tmp_path):
    case = CASES[0]
    score = run_fields.score_case(case, None)
    assert not any(s["passed"] for s in score["spots"]) and not score["passed"]
    summary = run_fields.summarize(CASES[:1], [{"id": case["id"], "score": score}])
    assert summary["blanks"] == [0, len(case["spots"])]
