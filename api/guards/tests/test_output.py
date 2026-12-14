import json
from pathlib import Path

import pytest

from api.guards.output import validate

LIMITS = json.loads(
    Path(__file__).parents[3].joinpath("shared/tools.json").read_text()
)["limits"]


def call(name, **input):
    return {"name": name, "input": input}


def test_drops_unknown_tool_page_out_of_range_and_extra_steps():
    calls = [call("nope"), call("delete_pages", pages=[9])] + [call("undo")] * 9
    valid, dropped = validate(calls, 3)
    assert [(d["index"], d["reason"]) for d in dropped[:2]] == [
        (0, "unknown_tool"),
        (1, "page_out_of_range"),
    ]
    assert {d["reason"] for d in dropped[2:]} == {"too_many_steps"}
    assert dropped[-1]["index"] == 10
    assert len(valid) == 6


def test_nine_valid_calls_drop_the_ninth():
    valid, dropped = validate([call("undo")] * 9, 3)
    assert len(valid) == LIMITS["max_steps"]
    assert dropped == [{"index": 8, "name": "undo", "reason": "too_many_steps"}]


def test_not_in_demo():
    _, dropped = validate([call("remind")], 3)
    assert dropped[0]["reason"] == "not_in_demo"


@pytest.mark.parametrize(
    "bad",
    [
        call("rotate_pages", pages=[1], degrees=45),
        call("rotate_pages", pages=[1]),
        call("delete_pages", pages=[]),
        call("delete_pages", pages=[0]),
        call("undo", extra=1),
        call("answer", text="x" * (LIMITS["answer_max_chars"] + 1)),
        {"input": {}},
        {"name": "undo", "input": []},
        "undo",
    ],
)
def test_invalid_input(bad):
    valid, dropped = validate([bad], 3)
    assert valid == []
    assert dropped[0]["reason"] == "invalid_input"


def test_pages_in_range():
    valid, dropped = validate(
        [
            call("move_page", **{"from": 1, "to": 3}),
            call("move_page", **{"from": 1, "to": 4}),
            call("add_item", type="check", page=3),
        ],
        3,
    )
    assert len(valid) == 2
    assert dropped == [{"index": 1, "name": "move_page", "reason": "page_out_of_range"}]


def test_page_count_must_be_positive():
    with pytest.raises(ValueError):
        validate([], 0)
