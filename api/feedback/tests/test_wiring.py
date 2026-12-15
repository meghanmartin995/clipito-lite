from api.feedback import wiring
from api.feedback.application import RecordFeedback
from api.feedback.infrastructure import langfuse_scores
from api.feedback.infrastructure.langfuse_scores import (
    LangfuseScores,
    NullScores,
    build_scores,
)


def test_null_scores_without_keys(monkeypatch):
    def boom(*args, **kwargs):
        raise AssertionError("no debe crear el cliente de Langfuse")

    monkeypatch.setattr(langfuse_scores, "Langfuse", boom)
    assert isinstance(build_scores(None, None, None), NullScores)
    assert isinstance(build_scores("pk", None, "https://eu"), NullScores)
    assert isinstance(build_scores(None, "sk", None), NullScores)
    assert isinstance(build_scores("", "", ""), NullScores)


def test_langfuse_scores_with_both_keys(monkeypatch):
    created = {}

    class FakeLangfuse:
        def __init__(self, **kwargs):
            created.update(kwargs)

    monkeypatch.setattr(langfuse_scores, "Langfuse", FakeLangfuse)
    scores = build_scores("pk", "sk", "https://cloud.langfuse.example")
    assert isinstance(scores, LangfuseScores)
    assert created == {
        "public_key": "pk",
        "secret_key": "sk",
        "host": "https://cloud.langfuse.example",
    }


def test_get_record_feedback_reads_env(monkeypatch):
    wiring.get_record_feedback.cache_clear()
    try:
        use_case = wiring.get_record_feedback()
        assert isinstance(use_case, RecordFeedback)
        assert isinstance(use_case._scores, NullScores)
    finally:
        wiring.get_record_feedback.cache_clear()
