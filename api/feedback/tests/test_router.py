"""`POST /api/feedback` con un doble del almacén de puntuaciones."""

import logging

import pytest
from fastapi.testclient import TestClient

from api.feedback.application import FeedbackUnavailable, RecordFeedback
from api.feedback.infrastructure.langfuse_scores import NullScores
from api.feedback.wiring import get_record_feedback
from api.main import create_app

TRACE_ID = "0123456789abcdef0123456789abcdef"


class FakeScores:
    def __init__(self, error: Exception | None = None):
        self.calls: list[tuple[str, int]] = []
        self.error = error

    def record(self, trace_id: str, value: int) -> bool:
        self.calls.append((trace_id, value))
        if self.error:
            raise self.error
        return True


def make(scores):
    app = create_app()
    app.dependency_overrides[get_record_feedback] = lambda: RecordFeedback(scores)
    return TestClient(app)


def test_feedback_down_records_zero():
    scores = FakeScores()
    response = make(scores).post(
        "/api/feedback", json={"trace_id": TRACE_ID, "value": 0}
    )
    assert response.status_code == 200
    assert response.json() == {"recorded": True}
    assert scores.calls == [(TRACE_ID, 0)]


def test_feedback_up_records_one():
    scores = FakeScores()
    response = make(scores).post(
        "/api/feedback", json={"trace_id": TRACE_ID, "value": 1}
    )
    assert response.status_code == 200
    assert scores.calls == [(TRACE_ID, 1)]


def test_feedback_without_langfuse_returns_not_recorded():
    response = make(NullScores()).post(
        "/api/feedback", json={"trace_id": TRACE_ID, "value": 1}
    )
    assert response.status_code == 200
    assert response.json() == {"recorded": False}


@pytest.mark.parametrize(
    "trace_id",
    [
        "texto libre",
        "0123456789ABCDEF0123456789ABCDEF",
        "0123456789abcdef0123456789abcde",
        "0123456789abcdef0123456789abcdef0",
        "0123456789abcdef0123456789abcdeg",
        "",
        None,
        123,
    ],
)
def test_feedback_rejects_bad_trace_id(trace_id):
    scores = FakeScores()
    response = make(scores).post(
        "/api/feedback", json={"trace_id": trace_id, "value": 1}
    )
    assert response.status_code == 422
    assert scores.calls == []


def test_feedback_rejects_missing_trace_id():
    scores = FakeScores()
    assert make(scores).post("/api/feedback", json={"value": 1}).status_code == 422
    assert scores.calls == []


@pytest.mark.parametrize("value", [2, -1, 0.5, True, False, "1", None])
def test_feedback_rejects_bad_value(value):
    scores = FakeScores()
    response = make(scores).post(
        "/api/feedback", json={"trace_id": TRACE_ID, "value": value}
    )
    assert response.status_code == 422
    assert scores.calls == []


def test_feedback_rejects_missing_value():
    scores = FakeScores()
    response = make(scores).post("/api/feedback", json={"trace_id": TRACE_ID})
    assert response.status_code == 422
    assert scores.calls == []


def test_feedback_rejects_extra_fields():
    scores = FakeScores()
    response = make(scores).post(
        "/api/feedback",
        json={"trace_id": TRACE_ID, "value": 1, "comment": "genial"},
    )
    assert response.status_code == 422
    assert scores.calls == []


def test_feedback_rejects_empty_body():
    scores = FakeScores()
    client = make(scores)
    assert client.post("/api/feedback").status_code == 422
    assert client.post("/api/feedback", json={}).status_code == 422
    assert (
        client.post(
            "/api/feedback",
            content="no es json",
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )
    assert scores.calls == []


def test_feedback_sdk_failure_returns_502(caplog):
    scores = FakeScores(FeedbackUnavailable("secreto-sk-lf-123 host interno"))
    with caplog.at_level(logging.WARNING):
        response = make(scores).post(
            "/api/feedback", json={"trace_id": TRACE_ID, "value": 0}
        )
    assert response.status_code == 502
    assert response.json() == {"detail": "No se pudo guardar el feedback"}
    assert "secreto" not in response.text and "secreto" not in caplog.text
    assert TRACE_ID not in caplog.text
