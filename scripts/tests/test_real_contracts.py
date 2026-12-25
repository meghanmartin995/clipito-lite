"""Tests de `scripts/real_contracts.py`: qué se apunta en GitHub y qué recibe la API, sin lanzar nada."""

from __future__ import annotations

import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publish
import real_contracts as run

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize(
    ("stats", "state"),
    [
        ({"expected": 140, "unexpected": 0, "flaky": 0, "skipped": 0}, "success"),
        ({"expected": 139, "unexpected": 1, "flaky": 0, "skipped": 0}, "failure"),
        ({"expected": 139, "unexpected": 0, "flaky": 1, "skipped": 0}, "failure"),
        ({"expected": 139, "unexpected": 0, "flaky": 0, "skipped": 1}, "failure"),
        ({"expected": 112, "unexpected": 0, "flaky": 0, "skipped": 0}, "failure"),
        ({}, "failure"),
    ],
)
def test_success_only_when_every_document_passes_in_every_browser(stats, state):
    passed, others = run.summary([{"stats": stats}])
    assert run.verdict(passed, others, 28)[0] == state


def test_adds_the_two_turns_and_a_missing_report_fails():
    good = {"stats": {"expected": 28}}
    assert run.summary([good, {"stats": {"expected": 111, "flaky": 1}}]) == (139, 1)
    assert run.verdict(*run.summary([good, {}]), 28)[0] == "failure"


def test_no_documents_is_a_failure():
    assert run.verdict(0, 0, 0)[0] == "failure"


def test_the_browsers_are_those_of_the_config_and_publish_reads_the_same_name():
    config = (ROOT / "e2e/real/real.config.js").read_text(encoding="utf-8")
    assert tuple(re.findall(r"\{ name: '(\w+)'", config)) == run.PROJECTS
    assert run.CONTEXT == publish.CONTEXT


def test_the_api_gets_only_its_key_and_a_budget(monkeypatch):
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "x")
    monkeypatch.setenv("DATABASE_URL", "x")
    env = run.api_environment("k")
    assert env["ANTHROPIC_API_KEY"] == "k"
    assert float(env["ASK_MONTHLY_BUDGET_USD"]) <= 5
    assert not {"LANGFUSE_SECRET_KEY", "DATABASE_URL", "SENTRY_DSN"} & env.keys()


def test_reads_the_key_without_quotes(tmp_path):
    file = tmp_path / ".env"
    file.write_text('OTHER=1\nANTHROPIC_API_KEY="abc=="\n')
    assert run.key_from_env(file) == "abc=="
    file.write_text("OTHER=1\n")
    assert run.key_from_env(file) == ""
