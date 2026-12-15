import pytest

from api.feedback.application import FeedbackUnavailable
from api.feedback.infrastructure.langfuse_scores import (
    SCORE_NAME,
    LangfuseScores,
    NullScores,
)

TRACE_ID = "0123456789abcdef0123456789abcdef"


class FakeClient:
    def __init__(self, error: Exception | None = None):
        self.scores: list[dict] = []
        self.error = error

    def create_score(self, **kwargs):
        if self.error:
            raise self.error
        self.scores.append(kwargs)


def test_record_creates_numeric_user_feedback_score():
    client = FakeClient()
    assert LangfuseScores(client).record(TRACE_ID, 0) is True
    assert len(client.scores) == 1
    score = client.scores[0]
    assert SCORE_NAME == "user_feedback"
    assert score["name"] == "user_feedback"
    assert score["value"] == 0
    assert score["trace_id"] == TRACE_ID
    assert score["data_type"] == "NUMERIC"


def test_score_id_derives_from_trace_id():
    client = FakeClient()
    scores = LangfuseScores(client)
    scores.record(TRACE_ID, 0)
    scores.record(TRACE_ID, 1)
    scores.record("f" * 32, 1)
    first, second, other = (s["score_id"] for s in client.scores)
    assert first == second
    assert TRACE_ID in first
    assert other != first


def test_sdk_error_becomes_feedback_unavailable():
    boom = RuntimeError("sk-lf-secreto")
    with pytest.raises(FeedbackUnavailable) as info:
        LangfuseScores(FakeClient(boom)).record(TRACE_ID, 1)
    assert info.value.__cause__ is boom
    assert "sk-lf" not in str(info.value)


def test_null_scores_record_nothing():
    assert NullScores().record(TRACE_ID, 1) is False
