"""Puntuaciones de feedback en Langfuse."""

from __future__ import annotations

from typing import Any

from langfuse import Langfuse

from api.feedback.application import FeedbackUnavailable

SCORE_NAME = "user_feedback"


class NullScores:
    def record(self, trace_id: str, value: int) -> bool:
        return False


class LangfuseScores:
    def __init__(self, client: Langfuse) -> None:
        self._client = client

    def record(self, trace_id: str, value: int) -> bool:
        try:
            self._client.create_score(
                name=SCORE_NAME,
                value=value,
                trace_id=trace_id,
                score_id=f"{trace_id}-{SCORE_NAME}",
                data_type="NUMERIC",
            )
        except Exception as error:
            raise FeedbackUnavailable("No se pudo guardar el feedback") from error
        return True


def build_scores(
    public_key: str | None, secret_key: str | None, host: str | None
) -> Any:
    """`LangfuseScores` si hay las dos claves; si no, `NullScores`."""
    if not public_key or not secret_key:
        return NullScores()
    return LangfuseScores(
        Langfuse(public_key=public_key, secret_key=secret_key, host=host or None)
    )
